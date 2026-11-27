import { createHash, randomBytes, scryptSync } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { createDatabaseClient } from '../src/client.ts';
import type { PrismaClient } from '../src/generated/client.ts';
import { assertLocalDatabase, loadRootEnv } from '../src/environment.ts';

export const demoId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const passwordHash = () => {
  const salt = randomBytes(16).toString('hex');
  // Unknown random demo password: no published/default login credentials.
  return `$scrypt$${salt}$${scryptSync(randomBytes(32), salt, 64).toString('hex')}`;
};

export async function seedDatabase(db: PrismaClient) {
  // Guard the actual client's caller configuration before any writes.
  if (process.env.ALLOW_DEMO_SEED !== 'true') throw new Error('Set ALLOW_DEMO_SEED=true explicitly for local DEMO seed');
  const url = process.env.DATABASE_URL;
  const kind = url && new URL(url).pathname === '/fb_post_pro_test' ? 'test' : 'dev';
  assertLocalDatabase(url, kind);
  const identity = await db.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
  if (identity[0]?.name !== `fb_post_pro_${kind}`) throw new Error('Connected database does not match guarded seed target');
  await db.$transaction(async tx => {
    // Serialize repeated/concurrent seed runs without truncation or overwriting owner data.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(27022026)`;
    for (const [n, code, name, monthly, yearly, accounts, groups, scheduled] of [
      [1, 'BASIC', 'DEMO Basic', 199000, 1990000, 2, 50, 10],
      [2, 'PRO', 'DEMO Pro', 499000, 4990000, 10, 500, 50],
      [3, 'BUSINESS', 'DEMO Business', 1290000, 12900000, 30, 2000, 200],
    ] as const) {
      await tx.plan.upsert({ where: { id: demoId(n) }, update: {}, create: {
        id: demoId(n), code, name, monthlyPriceVnd: monthly, yearlyPriceVnd: yearly,
        maxFacebookAccounts: accounts, maxSavedGroups: groups, maxScheduledTasks: scheduled,
      }});
    }
    for (const [n, label, role] of [[11, 'admin', 'ADMIN'], [12, 'active', 'CUSTOMER'], [13, 'expired', 'CUSTOMER']] as const) {
      await tx.user.upsert({ where: { id: demoId(n) }, update: {}, create: {
        id: demoId(n), email: `${label}@demo.fbpostpro.invalid`, displayName: `DEMO ${label}`,
        role, passwordHash: passwordHash(),
      }});
      for (let slot = 1; slot <= 10; slot++) await tx.post.upsert({
        where: { id: demoId(n * 100 + slot) }, update: {}, create: {
          id: demoId(n * 100 + slot), userId: demoId(n), slotNumber: slot,
          content: slot === 1 ? 'DEMO draft content' : '', status: 'DRAFT',
        },
      });
    }
    const now = new Date();
    for (const [n, user, plan, active] of [[21, 12, 2, true], [22, 13, 1, false]] as const) {
      await tx.subscription.upsert({ where: { id: demoId(n) }, update: {}, create: {
        id: demoId(n), userId: demoId(user), planId: demoId(plan), billingPeriod: 'MONTHLY',
        startsAt: new Date(now.getTime() - 40 * 86400000), expiresAt: new Date(now.getTime() + (active ? 30 : -10) * 86400000),
        status: active ? 'ACTIVE' : 'EXPIRED',
      }});
    }
    for (const [n, user] of [[31, 12], [32, 13]] as const) {
      await tx.facebookAccount.upsert({ where: { id: demoId(n) }, update: {}, create: {
        id: demoId(n), userId: demoId(user), displayName: 'DEMO manual account', connectionType: 'MANUAL_PROFILE', status: 'UNVERIFIED',
      }});
      await tx.facebookPage.upsert({ where: { id: demoId(n + 100) }, update: {}, create: {
        id: demoId(n + 100), userId: demoId(user), facebookAccountId: demoId(n), pageUid: `DEMO-${n}`,
        pageName: 'DEMO page (no publish permission)', pageUrl: 'https://www.facebook.com', canPublish: false,
      }});
      await tx.facebookGroup.upsert({ where: { id: demoId(n + 200) }, update: {}, create: {
        id: demoId(n + 200), userId: demoId(user), groupName: 'DEMO group', groupUrl: `https://www.facebook.com/groups/demo${n}`,
      }});
      await tx.groupCollection.upsert({ where: { id: demoId(n + 300) }, update: {}, create: {
        id: demoId(n + 300), userId: demoId(user), name: 'DEMO collection',
      }});
      await tx.groupCollectionItem.upsert({where:{collectionId_groupId:{collectionId:demoId(n+300),groupId:demoId(n+200)}},update:{},create:{collectionId:demoId(n+300),groupId:demoId(n+200),userId:demoId(user)}});
      await tx.extensionDevice.upsert({where:{id:demoId(n+400)},update:{},create:{id:demoId(n+400),userId:demoId(user),deviceName:'DEMO device',extensionVersion:'0.0.0-demo',deviceTokenHash:hash(randomBytes(32).toString('hex'))}});
    }
    await tx.post.upsert({where:{id:demoId(51)},update:{},create:{id:demoId(51),userId:demoId(12),status:'SAVED',savedName:'DEMO saved post',content:'DEMO saved content'}});
    await tx.mediaFile.upsert({where:{id:demoId(61)},update:{},create:{id:demoId(61),userId:demoId(12),originalName:'DEMO.png',storageKey:'demo/metadata-only/no-file.png',mimeType:'image/png',sizeBytes:0n,mediaType:'IMAGE',status:'PENDING'}});
    await tx.postMedia.upsert({where:{postId_mediaId:{postId:demoId(51),mediaId:demoId(61)}},update:{},create:{postId:demoId(51),mediaId:demoId(61),userId:demoId(12),sortOrder:0}});
    await tx.publishingTask.upsert({where:{id:demoId(71)},update:{},create:{id:demoId(71),userId:demoId(12),targetType:'GROUP',executionMode:'MANUAL_GROUP',status:'WAITING_CONFIRMATION',idempotencyKey:'DEMO-seed-task'}});
    await tx.publishingTaskItem.upsert({where:{id:demoId(81)},update:{},create:{id:demoId(81),taskId:demoId(71),userId:demoId(12),sourcePostId:demoId(51),groupId:demoId(231),contentSnapshot:'DEMO immutable content',destinationNameSnapshot:'DEMO group',destinationUrlSnapshot:'https://www.facebook.com/groups/demo31',status:'WAITING_CONFIRMATION'}});
    await tx.taskItemMedia.upsert({where:{taskItemId_mediaId:{taskItemId:demoId(81),mediaId:demoId(61)}},update:{},create:{taskItemId:demoId(81),mediaId:demoId(61),userId:demoId(12),sortOrder:0}});
    await tx.paymentOrder.upsert({where:{id:demoId(91)},update:{},create:{id:demoId(91),userId:demoId(12),planId:demoId(2),orderCode:'DEMO-SEED-PENDING',amountVnd:499000,billingPeriod:'MONTHLY',paymentMethod:'BANK_TRANSFER',expiresAt:new Date(now.getTime()+900000)}});
    await tx.auditLog.upsert({where:{id:demoId(101)},update:{},create:{id:demoId(101),actorUserId:demoId(11),action:'DEMO_SEED',entityType:'publishing_tasks',entityId:demoId(71),metadata:{demo:true}}});
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  loadRootEnv();
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  const db = createDatabaseClient(process.env.DATABASE_URL);
  try { await seedDatabase(db); console.log('Local DEMO seed completed (existing rows preserved)'); }
  finally { await db.$disconnect(); }
}
