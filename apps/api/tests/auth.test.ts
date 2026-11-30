import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { SignJWT } from 'jose';
import { getDatabase, disconnectDatabase } from '@fb-marketing-pro/database';
import { assertLocalDatabase } from '../../../packages/database/src/environment.ts';
import { parseConfig } from '../src/config/env.ts';
import { createApp, type LogEvent } from '../src/app.ts';
import { CaptureEmailService } from '../src/modules/auth/email.ts';
import { tokenHash } from '../src/lib/tokens.ts';
import { ownershipFor } from '../src/middleware/ownership.ts';
import { demoId } from '../../../packages/database/prisma/seed.ts';

assertLocalDatabase(process.env.TEST_DATABASE_URL, 'test');
assert.equal(process.env.DATABASE_URL, process.env.TEST_DATABASE_URL);
const db = getDatabase(), mail = new CaptureEmailService(), logs: LogEvent[] = [];
const config = parseConfig({ ...process.env, JWT_SECRET: randomBytes(48).toString('base64url'), AUTH_RATE_LIMIT: '1000', EMAIL_PROVIDER: 'capture', COOKIE_SECURE: 'false' });
const password = 'Phase03!Only-demo-password';
let server: Server, origin: string;
before(async () => {
  assert.equal((await db.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`)[0].name, 'fb_post_pro_test');
  const app = await createApp(db, config, mail, e => logs.push(e));
  server = app.listen(0, '127.0.0.1'); await new Promise<void>(resolve => server.once('listening', resolve));
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await disconnectDatabase(); });
async function request(path: string, body?: unknown, options: { token?: string; cookie?: string; csrf?: boolean; origin?: string } = {}) {
  const headers: Record<string,string> = {};
  if (body !== undefined) { headers['Content-Type'] = 'application/json'; headers.Origin = options.origin ?? config.APP_ORIGIN; if (options.csrf !== false) headers['X-CSRF-Protection'] = '1'; }
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.cookie) headers.Cookie = options.cookie;
  const res = await fetch(origin + path, { method: body === undefined ? 'GET' : 'POST', headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: res.status, body: await res.json() as any, cookies: res.headers.getSetCookie(), headers: res.headers };
}
async function register() {
  const email = `p03-${randomUUID()}@demo.invalid`;
  const result = await request('/api/auth/register', { email, displayName: 'DEMO Phase 03', password });
  assert.equal(result.status, 201); return { email, id: result.body.data.user.id as string, result };
}
async function login(email: string, pass = password) {
  const result = await request('/api/auth/login', { email, password: pass });
  assert.equal(result.status, 200); return { access: result.body.data.accessToken as string, cookie: result.cookies[0].split(';')[0], result };
}
function challenge(email: string, purpose: 'PASSWORD_RESET' | 'EMAIL_VERIFICATION') {
  const message = mail.messages.findLast(m => m.to === email && m.purpose === purpose); assert(message);
  return new URLSearchParams(new URL(message.url).hash.slice(1)).get(purpose === 'EMAIL_VERIFICATION' ? 'verify' : 'token')!;
}

test('AUTH-01: valid registration creates CUSTOMER and ten drafts without paid/trial subscription', async () => {
  const user = await register(); assert.equal(user.result.body.data.user.role, 'CUSTOMER');
  assert.equal(await db.post.count({ where: { userId: user.id } }), 10);
  assert.equal(await db.subscription.count({ where: { userId: user.id } }), 0);
  assert(await db.authChallenge.findFirst({ where: { userId: user.id, purpose: 'EMAIL_VERIFICATION' } }));
});
test('AUTH-02: normalized duplicate email rejected', async () => {
  const user = await register(); const result = await request('/api/auth/register', { email: ` ${user.email.toUpperCase()} `, displayName: 'DEMO duplicate', password });
  assert.equal(result.status, 409);
});
test('AUTH-03: public registration cannot assign ADMIN or status', async () => {
  const result = await request('/api/auth/register', { email: `${randomUUID()}@demo.invalid`, displayName: 'DEMO', password, role: 'ADMIN' }); assert.equal(result.status, 422);
});
test('AUTH-04: salted Argon2id hashes only; no plaintext password/challenge in DB', async () => {
  const a = await register(), b = await register(); const users = await db.user.findMany({ where: { id: { in: [a.id,b.id] } } });
  assert(users.every(u => u.passwordHash.startsWith('$argon2id$v=19$m=19456,t=2,p=1$'))); assert.notEqual(users[0].passwordHash, users[1].passwordHash);
  const token = challenge(a.email, 'EMAIL_VERIFICATION'); const row = await db.authChallenge.findUniqueOrThrow({ where: { tokenHash: tokenHash(token) } }); assert.notEqual(row.tokenHash, token);
});
test('AUTH-05: valid login updates last login and returns short-lived access token', async () => {
  const user = await register(), session = await login(user.email); assert.equal(session.result.body.data.expiresIn,900);
  assert((await db.user.findUniqueOrThrow({where:{id:user.id}})).lastLoginAt);
});
test('AUTH-06: wrong password and unknown email return identical generic errors', async () => {
  const user = await register(); const known = await request('/api/auth/login',{email:user.email,password:'incorrect'}), unknown = await request('/api/auth/login',{email:`${randomUUID()}@demo.invalid`,password:'incorrect'});
  assert.equal(known.status,401);assert.equal(known.body.error.code,unknown.body.error.code);assert.equal(known.body.error.message,unknown.body.error.message);
});
test('AUTH-07: locked user cannot login, access or refresh existing session', async () => {
  const user=await register(),session=await login(user.email);await db.user.update({where:{id:user.id},data:{status:'LOCKED'}});
  assert.equal((await request('/api/auth/login',{email:user.email,password})).status,401);
  assert.equal((await request('/api/users/me',undefined,{token:session.access})).status,401);
  assert.equal((await request('/api/auth/refresh',{}, {cookie:session.cookie})).status,401);
});
test('AUTH-08: expired JWT rejected', async () => {
  const user=await register();const token=await new SignJWT({sid:randomUUID()}).setProtectedHeader({alg:'HS256',typ:'JWT'}).setSubject(user.id).setIssuer(config.JWT_ISSUER).setAudience(config.JWT_AUDIENCE).setIssuedAt(Math.floor(Date.now()/1000)-100).setExpirationTime(Math.floor(Date.now()/1000)-1).sign(new TextEncoder().encode(config.JWT_SECRET));
  assert.equal((await request('/api/users/me',undefined,{token})).status,401);
});
test('AUTH-09: invalid signature rejected', async () => {
  const session=await login((await register()).email);const parts=session.access.split('.');parts[2]=Buffer.from(randomBytes(32)).toString('base64url');assert.equal((await request('/api/users/me',undefined,{token:parts.join('.')})).status,401);
});
test('AUTH-10: refresh rotates cookie/hash, revokes old access, retains absolute session expiry', async () => {
  const user=await register(),session=await login(user.email);const rotated=await request('/api/auth/refresh',{}, {cookie:session.cookie});assert.equal(rotated.status,200);assert.notEqual(rotated.cookies[0].split(';')[0],session.cookie);
  assert.equal((await request('/api/users/me',undefined,{token:session.access})).status,401);
  assert.equal((await request('/api/users/me',undefined,{token:rotated.body.data.accessToken})).status,200);
  const rows=await db.authSession.findMany({where:{userId:user.id}});assert.equal(rows.length,2);assert.equal(rows[0].expiresAt.getTime(),rows[1].expiresAt.getTime());
});
test('AUTH-11: replay rejects old token and revokes active descendant family', async () => {
  const session=await login((await register()).email);const rotated=await request('/api/auth/refresh',{}, {cookie:session.cookie});assert.equal(rotated.status,200);
  assert.equal((await request('/api/auth/refresh',{}, {cookie:session.cookie})).status,401);
  assert.equal((await request('/api/auth/refresh',{}, {cookie:rotated.cookies[0].split(';')[0]})).status,401);
});
test('AUTH-12: simultaneous refresh has one winner and safely revokes compromised family', async () => {
  const user=await register(),session=await login(user.email);const result=await Promise.all([request('/api/auth/refresh',{}, {cookie:session.cookie}),request('/api/auth/refresh',{}, {cookie:session.cookie})]);
  assert.deepEqual(result.map(r=>r.status).sort(),[200,401]);assert.equal(await db.authSession.count({where:{userId:user.id,revokedAt:null}}),0);
});
test('AUTH-13: logout revokes current device only and clears cookie', async () => {
  const user=await register(),a=await login(user.email),b=await login(user.email);const result=await request('/api/auth/logout',{}, {cookie:a.cookie});assert.equal(result.status,200);assert(result.cookies[0].includes('Expires=Thu, 01 Jan 1970'));
  assert.equal((await request('/api/users/me',undefined,{token:a.access})).status,401);assert.equal((await request('/api/users/me',undefined,{token:b.access})).status,200);
});
test('AUTH-14: explicitly revoked/expired session cannot refresh', async () => {
  const user=await register(),session=await login(user.email);await db.authSession.updateMany({where:{userId:user.id},data:{revokedAt:new Date()}});assert.equal((await request('/api/auth/refresh',{}, {cookie:session.cookie})).status,401);
});
test('AUTH-15: forgot-password response identical for known/unknown and contains no token', async () => {
  const user=await register();const a=await request('/api/auth/forgot-password',{email:user.email}),b=await request('/api/auth/forgot-password',{email:`${randomUUID()}@demo.invalid`});assert.equal(a.status,202);assert.deepEqual(a.body,b.body);assert(!JSON.stringify(a.body).includes(challenge(user.email,'PASSWORD_RESET')));
});
test('AUTH-16: expired reset token rejected', async () => {
  const user=await register();await request('/api/auth/forgot-password',{email:user.email});const token=challenge(user.email,'PASSWORD_RESET');await db.authChallenge.updateMany({where:{tokenHash:tokenHash(token)},data:{createdAt:new Date(Date.now()-100000),expiresAt:new Date(Date.now()-1000)}});assert.equal((await request('/api/auth/reset-password',{token,newPassword:password+'2'})).status,400);
});
test('AUTH-17: concurrent reset challenge consumed once', async () => {
  const user=await register();await request('/api/auth/forgot-password',{email:user.email});const token=challenge(user.email,'PASSWORD_RESET');const results=await Promise.all([request('/api/auth/reset-password',{token,newPassword:password+'2'}),request('/api/auth/reset-password',{token,newPassword:password+'2'})]);assert.deepEqual(results.map(r=>r.status).sort(),[200,400]);
});
test('AUTH-18: reset revokes all previous sessions and old password', async () => {
  const user=await register(),session=await login(user.email);await request('/api/auth/forgot-password',{email:user.email});await request('/api/auth/reset-password',{token:challenge(user.email,'PASSWORD_RESET'),newPassword:password+'2'});assert.equal((await request('/api/users/me',undefined,{token:session.access})).status,401);assert.equal((await request('/api/auth/login',{email:user.email,password})).status,401);await login(user.email,password+'2');
});
test('AUTH-19: email verification single use under concurrency', async () => {
  const user=await register();const token=challenge(user.email,'EMAIL_VERIFICATION');const results=await Promise.all([request('/api/auth/verify-email',{token}),request('/api/auth/verify-email',{token})]);assert.deepEqual(results.map(r=>r.status).sort(),[200,400]);assert((await db.user.findUniqueOrThrow({where:{id:user.id}})).emailVerifiedAt);
});
test('AUTH-20: challenge wrong purpose rejected without consuming valid token', async () => {
  const user=await register();const token=challenge(user.email,'EMAIL_VERIFICATION');assert.equal((await request('/api/auth/reset-password',{token,newPassword:password+'2'})).status,400);assert.equal((await request('/api/auth/verify-email',{token})).status,200);
});
test('AUTH-21: change password verifies current password, preserves current/revokes other sessions', async () => {
  const user=await register(),a=await login(user.email),b=await login(user.email);assert.equal((await request('/api/auth/change-password',{currentPassword:'incorrect',newPassword:password+'2'},{token:a.access})).status,401);assert.equal((await request('/api/auth/change-password',{currentPassword:password,newPassword:password+'2'},{token:a.access})).status,200);assert.equal((await request('/api/users/me',undefined,{token:a.access})).status,200);assert.equal((await request('/api/users/me',undefined,{token:b.access})).status,401);await login(user.email,password+'2');
});
test('AUTH-22: users/me and auth/me return only canonical safe public user fields', async () => {
  const session=await login((await register()).email);for(const route of ['/api/users/me','/api/auth/me']){const result=await request(route,undefined,{token:session.access});assert.equal(result.status,200);assert.deepEqual(Object.keys(result.body.data.user).sort(),['id','email','displayName','avatarUrl','role','status','emailVerifiedAt','lastLoginAt','createdAt','updatedAt'].sort());}
});
test('AUTH-23: CUSTOMER cannot access Admin API', async () => {const session=await login((await register()).email);assert.equal((await request('/api/admin/access',undefined,{token:session.access})).status,403);});
test('AUTH-24: missing access token gives 401 and requestId envelope', async () => {const result=await request('/api/users/me');assert.equal(result.status,401);assert.equal(result.body.error.requestId,result.headers.get('x-request-id'));});
test('AUTH-25: Admin role read from DB; demotion takes effect immediately', async () => {
  const user=await register();await db.user.update({where:{id:user.id},data:{role:'ADMIN'}});const session=await login(user.email);assert.equal((await request('/api/admin/access',undefined,{token:session.access})).status,200);await db.user.update({where:{id:user.id},data:{role:'CUSTOMER'}});assert.equal((await request('/api/admin/access',undefined,{token:session.access})).status,403);
});
test('AUTH-26: all 11 tenant ownership helpers deny foreign resources including Admin', async () => {
  const owner=await register();const check=ownershipFor(db);const ownPost=await db.post.findFirstOrThrow({where:{userId:owner.id}});const context={userId:owner.id,sessionId:randomUUID(),role:'ADMIN' as const};assert.equal((await check(context,'post',ownPost.id)).userId,owner.id);
  for(const [entity,n]of [['account',31],['page',131],['group',231],['collection',331],['post',51],['media',61],['task',71],['taskItem',81],['device',431],['subscription',21],['order',91]] as const){await assert.rejects(check(context,entity,demoId(n)),(e:any)=>e.status===404);}
});
test('AUTH-27: auth rate limit emits 429', async () => {
  const app=await createApp(db,{...config,AUTH_RATE_LIMIT:1},new CaptureEmailService(),()=>{});const s=app.listen(0,'127.0.0.1');await new Promise<void>(r=>s.once('listening',r));try{const target=`http://127.0.0.1:${(s.address()as{port:number}).port}/api/auth/login`;const opts={method:'POST',headers:{Origin:config.APP_ORIGIN,'Content-Type':'application/json','X-CSRF-Protection':'1'},body:JSON.stringify({email:'absent@demo.invalid',password:'wrong'})};assert.equal((await fetch(target,opts)).status,401);assert.equal((await fetch(target,opts)).status,429);}finally{s.closeAllConnections();await new Promise<void>(r=>s.close(()=>r()));}
});
test('AUTH-28: refresh cookie flags HttpOnly SameSite Strict restricted path, production Secure', async () => {
  const user=await register(),session=await login(user.email);assert(session.result.cookies[0].includes('HttpOnly'));assert(session.result.cookies[0].includes('SameSite=Strict'));assert(session.result.cookies[0].includes('Path=/api/auth'));assert(!session.result.cookies[0].includes('Domain='));
  const app=await createApp(db,{...config,COOKIE_SECURE:true},mail,()=>{});const s=app.listen(0,'127.0.0.1');await new Promise<void>(r=>s.once('listening',r));try{const r=await fetch(`http://127.0.0.1:${(s.address()as{port:number}).port}/api/auth/login`,{method:'POST',headers:{Origin:config.APP_ORIGIN,'Content-Type':'application/json','X-CSRF-Protection':'1'},body:JSON.stringify({email:user.email,password})});const cookie=r.headers.getSetCookie()[0];assert(cookie.startsWith('__Secure-fb_refresh='));assert(cookie.includes('; Secure'));}finally{s.closeAllConnections();await new Promise<void>(r=>s.close(()=>r()));}
});
test('AUTH-29: CSRF/custom header and CORS reject untrusted state changes', async () => {
  const session=await login((await register()).email);assert.equal((await request('/api/auth/refresh',{}, {cookie:session.cookie,csrf:false})).status,403);assert.equal((await request('/api/auth/logout',{}, {cookie:session.cookie,origin:'https://evil.invalid'})).status,403);assert.equal((await request('/api/auth/refresh',{}, {cookie:session.cookie})).status,200);
});
test('AUTH-30: audit logs and structured logs contain no passwords or tokens', async () => {
  const user=await register(),session=await login(user.email);await request('/api/auth/logout',{}, {cookie:session.cookie});const entries=await db.auditLog.findMany({where:{actorUserId:user.id}});assert(entries.some(e=>e.action==='LOGIN_SUCCEEDED'));assert(entries.some(e=>e.action==='LOGOUT'));
  const text=JSON.stringify([...entries,...logs]);for(const secret of [password,session.access,session.cookie.split('=')[1],challenge(user.email,'EMAIL_VERIFICATION')])assert(!text.includes(secret));assert(!text.includes('passwordHash'));assert(entries.every(e=>JSON.stringify(e.metadata)==='{}'));
});
test('AUTH-31: invalid production config fails closed', () => {
  for(const env of [{...process.env,NODE_ENV:'production',JWT_SECRET:config.JWT_SECRET},{...process.env,JWT_SECRET:'short'},{...process.env,JWT_SECRET:'CHANGE_ME_LOCAL'.repeat(5)}])assert.throws(()=>parseConfig(env));
  const valid=parseConfig({...process.env,NODE_ENV:'production',JWT_SECRET:randomBytes(48).toString('base64url'),APP_ORIGIN:'https://app.example.com',COOKIE_SECURE:'true',EMAIL_PROVIDER:'smtp',SMTP_HOST:'smtp.example.com',SMTP_USER:'configured',SMTP_PASSWORD:'test-only-not-real',EMAIL_FROM:'no-reply@example.com'});assert.equal(valid.COOKIE_SECURE,true);
});
test('FOUNDATION: health/readiness, security headers, malformed JSON and body size', async () => {
  const health=await request('/api/health'),ready=await request('/api/ready');assert.equal(health.status,200);assert.equal(ready.status,200);assert.equal(health.headers.get('x-content-type-options'),'nosniff');assert(!JSON.stringify(health.body).includes('postgres'));
  const headers={Origin:config.APP_ORIGIN,'Content-Type':'application/json','X-CSRF-Protection':'1'};assert.equal((await fetch(origin+'/api/auth/login',{method:'POST',headers,body:'{bad'})).status,400);assert.equal((await fetch(origin+'/api/auth/login',{method:'POST',headers,body:JSON.stringify({long:'x'.repeat(17000)})})).status,413);
});
