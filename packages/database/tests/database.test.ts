import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Pool, type PoolClient } from 'pg';
import { createDatabaseClient } from '../src/client.ts';
import { assertLocalDatabase, assertTestDatabase } from '../src/environment.ts';
import { readUserPosts } from '../src/queries.ts';
import { demoId as id, seedDatabase } from '../prisma/seed.ts';

const url = assertLocalDatabase(process.env.TEST_DATABASE_URL, 'test');
assert.equal(process.env.DATABASE_URL, url, 'Use bun run db:test so migration and Prisma use the guarded test URL');
const pool = new Pool({ connectionString: url, max: 5 });
const db = createDatabaseClient(url);
before(async () => {
  assert.equal((await pool.query('SELECT current_database() AS db')).rows[0].db, 'fb_post_pro_test');
  process.env.ALLOW_DEMO_SEED = 'true';
  await seedDatabase(db);
});
after(async () => { await db.$disconnect(); await pool.end(); });

async function transaction(fn: (c: PoolClient) => Promise<void>) {
  const c = await pool.connect();
  try { await c.query('BEGIN'); await fn(c); }
  finally { await c.query('ROLLBACK'); c.release(); }
}
async function rejected(c: PoolClient, sql: string, params: unknown[] = [], codes = ['23514', '23503', '23505']) {
  await c.query('SAVEPOINT invalid_write');
  try {
    await assert.rejects(c.query(sql, params), (e: { code?: string }) => codes.includes(e.code ?? ''));
  } finally { await c.query('ROLLBACK TO SAVEPOINT invalid_write'); }
}
const a = id(12), b = id(13), group = id(231), otherGroup = id(232), post = id(51), media = id(61), task = id(71), item = id(81);
const insertItem = `INSERT INTO publishing_task_items(task_id,user_id,source_post_id,group_id,page_id,content_snapshot,destination_name_snapshot,destination_url_snapshot) VALUES($1,$2,$3,$4,$5,'DEMO snapshot','DEMO destination','https://www.facebook.com')`;

test('DB-01: email normalization rejects case/whitespace duplicate', () => transaction(async c => {
  await rejected(c, 'INSERT INTO users(email,display_name,password_hash) SELECT upper(email)||\' \',\'DEMO duplicate\',password_hash FROM users WHERE id=$1', [a], ['23505']);
}));
test('DB-02: duplicate per-user draft slot rejected', () => transaction(async c => {
  await rejected(c, "INSERT INTO posts(user_id,slot_number,status) VALUES($1,1,'DRAFT')", [a], ['23505']);
}));
test('DB-03: draft slots outside 1..10 and invalid SAVED shape rejected', () => transaction(async c => {
  for (const slot of [0,11]) await rejected(c, 'UPDATE posts SET slot_number=$1 WHERE id=$2', [slot,id(1201)], ['23514']);
  await rejected(c, "INSERT INTO posts(user_id,status) VALUES($1,'SAVED')",[a],['23514']);
}));
test('DB-04: cross-user collection membership rejected', () => transaction(async c => {
  await rejected(c, 'INSERT INTO group_collection_items(collection_id,group_id,user_id) VALUES($1,$2,$3)',[id(331),otherGroup,a],['23503']);
}));
test('DB-05: one group can belong to multiple collections', () => transaction(async c => {
  const col=(await c.query('INSERT INTO group_collections(user_id,name) VALUES($1,\'DEMO second\') RETURNING id',[a])).rows[0].id;
  await c.query('INSERT INTO group_collection_items(collection_id,group_id,user_id) VALUES($1,$2,$3)',[col,group,a]);
  assert.equal((await c.query('SELECT count(*)::int n FROM group_collection_items WHERE group_id=$1',[group])).rows[0].n,2);
}));
test('DB-06: deleting collection preserves group', () => transaction(async c => {
  await c.query('DELETE FROM group_collections WHERE id=$1',[id(331)]);
  assert.equal((await c.query('SELECT count(*)::int n FROM groups WHERE id=$1',[group])).rows[0].n,1);
}));
test('DB-07: cross-user post media rejected', () => transaction(async c => {
  await rejected(c,'INSERT INTO post_media(post_id,media_id,user_id,sort_order) VALUES($1,$2,$3,0)',[id(1301),media,b],['23503']);
}));
test('DB-08: cross-user page/account rejected', () => transaction(async c => {
  await rejected(c,'UPDATE facebook_pages SET facebook_account_id=$1 WHERE id=$2',[id(32),id(131)],['23503']);
}));
test('DB-09: task idempotency key scoped to owner', () => transaction(async c => {
  await rejected(c,"INSERT INTO publishing_tasks(user_id,target_type,execution_mode,idempotency_key) VALUES($1,'GROUP','MANUAL_GROUP','DEMO-seed-task')",[a],['23505']);
  await c.query("INSERT INTO publishing_tasks(user_id,target_type,execution_mode,idempotency_key) VALUES($1,'GROUP','MANUAL_GROUP','DEMO-seed-task')",[b]);
}));
test('DB-10: item with both destinations rejected', () => transaction(async c => {
  await rejected(c,insertItem,[task,a,post,group,id(131)],['23514']);
}));
test('DB-11: item without destination rejected', () => transaction(async c => {
  await rejected(c,insertItem,[task,a,post,null,null],['23514']);
}));
test('DB-12: item target type must match parent', () => transaction(async c => {
  await rejected(c,insertItem,[task,a,post,null,id(131)],['23514']);
}));
test('DB-13: cross-user source post rejected', () => transaction(async c => {
  await rejected(c,insertItem,[task,a,id(1301),group,null],['23514']);
}));
test('DB-14: cross-user task media rejected', () => transaction(async c => {
  const m=(await c.query("INSERT INTO media_files(user_id,original_name,storage_key,mime_type,size_bytes,media_type) VALUES($1,'DEMO.png',$2,'image/png',0,'IMAGE') RETURNING id",[b,randomUUID()])).rows[0].id;
  await rejected(c,'INSERT INTO task_item_media(task_item_id,media_id,user_id,sort_order) VALUES($1,$2,$3,1)',[item,m,a],['23503']);
}));
test('DB-15: editing source leaves immutable task snapshot', () => transaction(async c => {
  await c.query("UPDATE posts SET content='DEMO edited' WHERE id=$1",[post]);
  assert.equal((await c.query('SELECT content_snapshot FROM publishing_task_items WHERE id=$1',[item])).rows[0].content_snapshot,'DEMO immutable content');
  await rejected(c,"UPDATE publishing_task_items SET content_snapshot='overwrite' WHERE id=$1",[item],['23514']);
}));
test('DB-16: source deletion sets source null and retains history', () => transaction(async c => {
  await c.query('DELETE FROM posts WHERE id=$1',[post]);
  const row=(await c.query('SELECT source_post_id,content_snapshot FROM publishing_task_items WHERE id=$1',[item])).rows[0];
  assert.equal(row.source_post_id,null);assert.equal(row.content_snapshot,'DEMO immutable content');
}));
test('DB-17: referenced media and snapshot association cannot be deleted', () => transaction(async c => {
  await c.query('DELETE FROM post_media WHERE media_id=$1',[media]);
  await rejected(c,'DELETE FROM media_files WHERE id=$1',[media],['23503']);
  await rejected(c,'DELETE FROM task_item_media WHERE task_item_id=$1',[item],['23514']);
}));
test('DB-18: negative member count rejected', () => transaction(async c => {
  await rejected(c,'UPDATE groups SET member_count=-1 WHERE id=$1',[group],['23514']);
}));
test('DB-19: negative attempt count rejected', () => transaction(async c => {
  await rejected(c,'UPDATE publishing_task_items SET attempt_count=-1 WHERE id=$1',[item],['23514']);
}));
test('DB-20: negative prices/quotas rejected', () => transaction(async c => {
  for(const column of ['monthly_price_vnd','yearly_price_vnd','max_facebook_accounts','max_saved_groups','max_scheduled_tasks'])
    await rejected(c,`UPDATE plans SET ${column}=-1 WHERE id=$1`,[id(1)],['23514']);
}));
test('DB-21: invalid subscription period / second ACTIVE rejected', () => transaction(async c => {
  await rejected(c,'UPDATE subscriptions SET expires_at=starts_at WHERE id=$1',[id(21)],['23514']);
  await rejected(c,"INSERT INTO subscriptions(user_id,plan_id,billing_period,starts_at,expires_at,status) VALUES($1,$2,'MONTHLY',now(),now()+interval '1 day','ACTIVE')",[a,id(2)],['23505']);
}));
test('DB-22: duplicate order code rejected', () => transaction(async c => {
  await rejected(c,"INSERT INTO payment_orders(user_id,plan_id,order_code,amount_vnd,billing_period,payment_method,expires_at) VALUES($1,$2,'DEMO-SEED-PENDING',1,'MONTHLY','VIETQR',now())",[a,id(2)],['23505']);
}));
test('DB-23: concurrent payment application grants once; rollback preserves retry', async () => {
  // Retain this committed history in the isolated test DB; never truncate business tables.
  const user=randomUUID(), sub=randomUUID(), order=randomUUID();
  const c=await pool.connect();
  try {
    await c.query("INSERT INTO users(id,email,display_name,password_hash) SELECT $1,$2,'DEMO race',password_hash FROM users WHERE id=$3",[user,`${user}@demo.invalid`,a]);
    await c.query("INSERT INTO subscriptions(id,user_id,plan_id,billing_period,starts_at,expires_at,status) VALUES($1,$2,$3,'MONTHLY',now(),now()+interval '1 day','ACTIVE')",[sub,user,id(2)]);
    await c.query("INSERT INTO payment_orders(id,user_id,plan_id,order_code,amount_vnd,billing_period,payment_method,status,paid_at,expires_at) VALUES($1,$2,$3,$4,499000,'MONTHLY','VIETQR','PAID',now(),now()+interval '1 day')",[order,user,id(2),`DEMO-RACE-${order}`]);
    const before=(await c.query('SELECT expires_at FROM subscriptions WHERE id=$1',[sub])).rows[0].expires_at.getTime();
    const claim=async(fail=false)=>{const x=await pool.connect();try{await x.query('BEGIN');const r=await x.query('UPDATE payment_orders SET subscription_applied_at=now() WHERE id=$1 AND status=\'PAID\' AND subscription_applied_at IS NULL RETURNING id',[order]);if(r.rowCount)await x.query("UPDATE subscriptions SET expires_at=expires_at+interval '1 day' WHERE id=$1",[sub]);if(fail)throw new Error('simulated rollback');await x.query('COMMIT');return r.rowCount;}catch(e){await x.query('ROLLBACK');throw e;}finally{x.release();}};
    await assert.rejects(claim(true),/simulated rollback/);
    assert.equal((await c.query('SELECT subscription_applied_at FROM payment_orders WHERE id=$1',[order])).rows[0].subscription_applied_at,null);
    assert.deepEqual((await Promise.all([claim(),claim()])).sort(),[0,1]);
    assert.equal((await c.query('SELECT expires_at FROM subscriptions WHERE id=$1',[sub])).rows[0].expires_at.getTime()-before,86400000);
    await transaction(async x=>{await rejected(x,'UPDATE payment_orders SET subscription_applied_at=NULL WHERE id=$1',[order],['23514']);});
  } finally { c.release(); }
});
test('DB-24: seed rerun preserves row counts and existing values', async () => {
  const count=async()=> (await pool.query('SELECT (SELECT count(*) FROM users)::int users,(SELECT count(*) FROM posts)::int posts,(SELECT count(*) FROM payment_orders)::int orders,(SELECT count(*) FROM audit_logs)::int audit')).rows[0];
  const initial=await count();await seedDatabase(db);await seedDatabase(db);assert.deepEqual(await count(),initial);
});
test('DB-25: implemented scoped Prisma query returns only requested user posts/media', async () => {
  for(const owner of [a,b]){
    const posts=await readUserPosts(db,owner);assert(posts.length>=10);
    assert(posts.every(p=>p.userId===owner&&p.media.every(m=>m.userId===owner&&m.media.userId===owner)));
    assert(!posts.some(p=>p.userId===(owner===a?b:a)));
  }
});
test('DB-26: migrations applied and 19 business tables plus one operational table exist', async () => {
  const rows=(await pool.query('SELECT migration_name,finished_at FROM _prisma_migrations WHERE rolled_back_at IS NULL')).rows;
  assert.deepEqual(rows.map(r=>r.migration_name).sort(),['202611270001_initial','202611270002_integrity','202611270003_session_family','202611270004_queue_lease','202611270005_integrations','20261127120000_006_edge_rate_limits','202611280001_server_only_rls','202611280002_group_profile','202611300001_user_delete_cleanup']);assert(rows.every(r=>r.finished_at));
  assert.equal((await pool.query("SELECT count(*)::int n FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' AND table_name <> '_prisma_migrations'")).rows[0].n,20);
});
test('DB-27: every custom CHECK, partial index and trigger exists', async () => {
  const sql=readFileSync(new URL('../prisma/migrations/202611270002_integrity/migration.sql',import.meta.url),'utf8');
  const checks=[...sql.matchAll(/ADD CONSTRAINT (\w+)/g)].map(m=>m[1]);
  const actual=(await pool.query("SELECT conname FROM pg_constraint WHERE contype='c' AND connamespace='public'::regnamespace")).rows.map(r=>r.conname);
  for(const name of checks)assert(actual.includes(name),name);
  const indexes=(await pool.query("SELECT indexname FROM pg_indexes WHERE schemaname='public' AND indexdef LIKE '% WHERE %'")).rows.map(r=>r.indexname);
  assert(indexes.includes('subscriptions_one_active'));assert(indexes.includes('payment_provider_once'));
  const triggers=(await pool.query("SELECT tgname FROM pg_trigger WHERE NOT tgisinternal")).rows.map(r=>r.tgname);
  for(const name of [...sql.matchAll(/CREATE TRIGGER (\w+)/g)].map(m=>m[1]))assert(triggers.includes(name),name);
});
test('DB-28: test guard rejects production, dev, aliases/options and identical DB', () => {
  for(const bad of [undefined,'postgresql://u:p@db.example.com/fb_post_pro_test','postgresql://u:p@127.0.0.1/fb_post_pro_dev','postgresql://u:p@localhost/production','postgresql://u:p@localhost/fb_post_pro_test?options=-csearch_path=other'])assert.throws(()=>assertTestDatabase(bad));
  assert.throws(()=>assertTestDatabase(url,url));
  const original=process.env.NODE_ENV;process.env.NODE_ENV='production';try{assert.throws(()=>assertTestDatabase(url));}finally{process.env.NODE_ENV=original;}
});
test('DB-29: same normalized group URL and UID cannot duplicate', () => transaction(async c => {
  await rejected(c,"INSERT INTO groups(user_id,group_name,group_url) VALUES($1,'DEMO duplicate','http://m.facebook.com/groups/demo31/?ref=test')",[a],['23505']);
  await c.query("INSERT INTO groups(user_id,group_name,group_url,group_uid) VALUES($1,'DEMO numeric','https://www.facebook.com/groups/123','123')",[a]);
  await rejected(c,"INSERT INTO groups(user_id,group_name,group_url,group_uid) VALUES($1,'DEMO UID duplicate','https://www.facebook.com/groups/other','123')",[a],['23505']);
}));
test('DB-30: task mode, confirmation and immutable parent enforced', () => transaction(async c => {
  await rejected(c,"INSERT INTO publishing_tasks(user_id,target_type,execution_mode,idempotency_key) VALUES($1,'PAGE','MANUAL_GROUP','invalid')",[a],['23514']);
  await rejected(c,"UPDATE publishing_task_items SET status='SUCCESS',confirmation_type=NULL WHERE id=$1",[item],['23514']);
  await rejected(c,"UPDATE publishing_task_items SET status='SUCCESS',confirmation_type='API' WHERE id=$1",[item],['23514']);
  await rejected(c,"UPDATE publishing_tasks SET target_type='PAGE',execution_mode='META_PAGE_API',facebook_account_id=$1 WHERE id=$2",[id(31),task],['23514']);
}));
test('DB-31: audit append-only and ownership immutable', () => transaction(async c => {
  await rejected(c,"UPDATE audit_logs SET action='tamper' WHERE id=$1",[id(101)],['23514']);
  await rejected(c,'DELETE FROM audit_logs WHERE id=$1',[id(101)],['23514']);
  await rejected(c,'UPDATE posts SET user_id=$1 WHERE id=$2',[b,post],['23514']);
}));
test('DB-32: revoked device cannot heartbeat or clear revocation', () => transaction(async c => {
  await c.query('UPDATE extension_devices SET revoked_at=now() WHERE id=$1',[id(431)]);
  await rejected(c,'UPDATE extension_devices SET last_seen_at=now() WHERE id=$1',[id(431)],['23514']);
  await rejected(c,'UPDATE extension_devices SET revoked_at=NULL WHERE id=$1',[id(431)],['23514']);
}));
test('DB-33: quoted payment values and provider transaction remain unique', () => transaction(async c => {
  await rejected(c,'UPDATE payment_orders SET amount_vnd=1 WHERE id=$1',[id(91)],['23514']);
  await c.query("UPDATE payment_orders SET provider_reference='DEMO-duplicate-provider' WHERE id=$1",[id(91)]);
  await rejected(c,"INSERT INTO payment_orders(user_id,plan_id,order_code,amount_vnd,billing_period,payment_method,provider_reference,expires_at) VALUES($1,$2,$3,0,'MONTHLY','BANK_TRANSFER','DEMO-duplicate-provider',now())",[a,id(2),randomUUID()],['23505']);
}));
