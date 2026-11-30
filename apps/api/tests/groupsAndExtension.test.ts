import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { getDatabase, disconnectDatabase } from '@fb-marketing-pro/database';
import { assertLocalDatabase } from '../../../packages/database/src/environment.ts';
import { parseConfig } from '../src/config/env.ts';
import { createApp } from '../src/app.ts';
import { CaptureEmailService } from '../src/modules/auth/email.ts';

assertLocalDatabase(process.env.TEST_DATABASE_URL, 'test');
assert.equal(process.env.DATABASE_URL, process.env.TEST_DATABASE_URL);

const db = getDatabase();
const mail = new CaptureEmailService();
const prevFreeAccess = process.env.FREE_ACCESS;
process.env.FREE_ACCESS = 'true';

const config = parseConfig({
  ...process.env,
  JWT_SECRET: randomBytes(48).toString('base64url'),
  AUTH_RATE_LIMIT: '200',
  EMAIL_PROVIDER: 'capture',
  COOKIE_SECURE: 'false',
});
const password = 'Phase03!Only-demo-password';
let server: Server;
let origin: string;

before(async () => {
  assert.equal((await db.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`)[0].name, 'fb_post_pro_test');
  const app = await createApp(db, config, mail, () => {});
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

after(async () => {
  if (prevFreeAccess === undefined) delete process.env.FREE_ACCESS;
  else process.env.FREE_ACCESS = prevFreeAccess;
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await disconnectDatabase();
});

async function api(
  baseOrigin: string,
  path: string,
  options: {
    method?: string;
    body?: unknown;
    token?: string;
    deviceToken?: string;
    cookie?: string;
  } = {}
) {
  const method = options.method ?? (options.body !== undefined ? 'POST' : 'GET');
  const headers: Record<string, string> = {};
  if (method !== 'GET') {
    headers['Content-Type'] = 'application/json';
    headers.Origin = config.APP_ORIGIN;
    headers['X-CSRF-Protection'] = '1';
  }
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.deviceToken) headers.Authorization = `Device ${options.deviceToken}`;
  if (options.cookie) headers.Cookie = options.cookie;

  const res = await fetch(baseOrigin + path, {
    method,
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
  return {
    status: res.status,
    body: (await res.json()) as any,
    cookies: res.headers.getSetCookie(),
  };
}

async function registerAndLogin(label: string) {
  const email = `ext-${label}-${randomUUID()}@demo.invalid`;
  const reg = await api(origin, '/api/auth/register', {
    body: { email, displayName: `User ${label}`, password },
  });
  assert.equal(reg.status, 201);
  const loginRes = await api(origin, '/api/auth/login', {
    body: { email, password },
  });
  assert.equal(loginRes.status, 200);
  return {
    userId: reg.body.data.user.id as string,
    email,
    accessToken: loginRes.body.data.accessToken as string,
  };
}

test('EXT-01: unauthenticated /auth/refresh without cookie does not burn shared auth rate limit bucket', async () => {
  const strictConfig = parseConfig({
    ...process.env,
    JWT_SECRET: randomBytes(48).toString('base64url'),
    AUTH_RATE_LIMIT: '5',
    EMAIL_PROVIDER: 'capture',
    COOKIE_SECURE: 'false',
  });
  const app = await createApp(db, strictConfig, mail, () => {});
  const strictServer = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => strictServer.once('listening', resolve));
  const strictOrigin = `http://127.0.0.1:${(strictServer.address() as { port: number }).port}`;

  try {
    for (let i = 0; i < 12; i++) {
      const r = await api(strictOrigin, '/api/auth/refresh', { body: {} });
      assert.equal(r.status, 401);
      assert.equal(r.body.error.code, 'UNAUTHENTICATED');
    }
    const afterRefreshStorm = await api(strictOrigin, '/api/auth/login', {
      body: { email: 'nobody@demo.invalid', password },
    });
    assert.equal(afterRefreshStorm.status, 401);
  } finally {
    strictServer.closeAllConnections();
    await new Promise<void>((resolve) => strictServer.close(() => resolve()));
  }
});

test('EXT-02: /extension/pair rotates previousDeviceId for same user and ignores foreign user device ID', async () => {
  const userA = await registerAndLogin('a');
  const userB = await registerAndLogin('b');

  const code1 = await api(origin, '/api/extension/pairing-code', {
    token: userA.accessToken,
    body: {},
  });
  assert.equal(code1.status, 200);
  const pair1 = await api(origin, '/api/extension/pair', {
    body: {
      code: code1.body.data.code,
      deviceName: 'Chrome Companion',
      extensionVersion: '1.6.5',
    },
  });
  assert.equal(pair1.status, 200);
  const device1Id = pair1.body.data.device.id as string;

  // User B pairs and maliciously passes User A's device ID — User A's device MUST stay active!
  const codeB = await api(origin, '/api/extension/pairing-code', {
    token: userB.accessToken,
    body: {},
  });
  const pairB = await api(origin, '/api/extension/pair', {
    body: {
      code: codeB.body.data.code,
      deviceName: 'Chrome Companion',
      extensionVersion: '1.6.5',
      previousDeviceId: device1Id,
    },
  });
  assert.equal(pairB.status, 200);

  const devicesAAfterForeign = await api(origin, '/api/extension/devices', {
    token: userA.accessToken,
  });
  const activeA1 = devicesAAfterForeign.body.data.filter((d: any) => !d.revokedAt);
  assert.equal(activeA1.length, 1);
  assert.equal(activeA1[0].id, device1Id);

  // User A reloads/restarts Chrome and re-pairs with previousDeviceId = device1Id -> revokes device1Id cleanly
  const code2 = await api(origin, '/api/extension/pairing-code', {
    token: userA.accessToken,
    body: {},
  });
  const pair2 = await api(origin, '/api/extension/pair', {
    body: {
      code: code2.body.data.code,
      deviceName: 'Chrome Companion',
      extensionVersion: '1.6.5',
      previousDeviceId: device1Id,
    },
  });
  assert.equal(pair2.status, 200);
  const device2Id = pair2.body.data.device.id as string;
  assert.notEqual(device2Id, device1Id);

  const devicesAfter = await api(origin, '/api/extension/devices', {
    token: userA.accessToken,
  });
  const activeAfter = devicesAfter.body.data.filter((d: any) => !d.revokedAt);
  const revokedAfter = devicesAfter.body.data.filter((d: any) => Boolean(d.revokedAt));
  assert.equal(activeAfter.length, 1);
  assert.equal(activeAfter[0].id, device2Id);
  assert.equal(revokedAfter.length, 1);
  assert.equal(revokedAfter[0].id, device1Id);
});

test('EXT-03: per-profile group sync deduplicates case-insensitively, restores archived groups, and isolates tasks per profile', async () => {
  const user = await registerAndLogin('profiles');

  const code = await api(origin, '/api/extension/pairing-code', {
    token: user.accessToken,
    body: {},
  });
  const pair = await api(origin, '/api/extension/pair', {
    body: {
      code: code.body.data.code,
      deviceName: 'Chrome Companion',
      extensionVersion: '1.6.5',
    },
  });
  const deviceToken = pair.body.data.deviceToken as string;

  // Profile 1 & Profile 2 synced
  const prof1 = await api(origin, '/api/extension/profile-sync', {
    deviceToken,
    body: { displayName: 'Profile One', facebookUid: '100000111' },
  });
  assert.equal(prof1.status, 200);
  const acc1Id = prof1.body.data.id as string;

  const prof2 = await api(origin, '/api/extension/profile-sync', {
    deviceToken,
    body: { displayName: 'Profile Two', facebookUid: '100000222' },
  });
  assert.equal(prof2.status, 200);
  const acc2Id = prof2.body.data.id as string;

  // Same group URL with mixed casing/duplicates under Profile 1 -> only 1 saved; same URL also allowed independently under Profile 2!
  const sync1 = await api(origin, '/api/extension/groups-sync', {
    deviceToken,
    body: {
      facebookAccountId: acc1Id,
      rows: [
        { groupName: 'Marketing Group A', groupUrl: 'https://www.facebook.com/groups/marketing-slug/', groupUid: null },
        { groupName: 'Duplicate Mixed Case', groupUrl: 'https://www.facebook.com/groups/Marketing-Slug', groupUid: null },
        { groupName: 'Numeric Group', groupUrl: 'https://www.facebook.com/groups/987654321/', groupUid: '987654321' },
      ],
    },
  });
  assert.equal(sync1.status, 200);
  assert.equal(sync1.body.data.insertedCount, 2);
  assert.equal(sync1.body.data.skippedCount, 1);

  const sync2 = await api(origin, '/api/extension/groups-sync', {
    deviceToken,
    body: {
      facebookAccountId: acc2Id,
      rows: [
        { groupName: 'Marketing Group On Profile 2', groupUrl: 'https://www.facebook.com/groups/marketing-slug', groupUid: null },
      ],
    },
  });
  assert.equal(sync2.status, 200);
  assert.equal(sync2.body.data.insertedCount, 1);

  // Soft-delete group from Profile 1 via web /api/groups/:id, then re-add via /api/groups -> cleanly restored (not P2002!)
  const list1 = await api(origin, `/api/groups?facebookAccountId=${acc1Id}`, {
    token: user.accessToken,
  });
  assert.equal(list1.status, 200);
  const p1Numeric = list1.body.data.items.find((g: any) => g.groupUid === '987654321');
  assert(p1Numeric);
  const p2Group = (await api(origin, `/api/groups?facebookAccountId=${acc2Id}`, { token: user.accessToken })).body.data.items.find(
    (g: any) => g.facebookAccountId === acc2Id
  );
  assert(p2Group);

  const delRes = await api(origin, `/api/groups/${p1Numeric.id}`, {
    method: 'DELETE',
    token: user.accessToken,
    body: {},
  });
  assert.equal(delRes.status, 200);

  const restoreRes = await api(origin, '/api/groups', {
    token: user.accessToken,
    body: {
      facebookAccountId: acc1Id,
      groupName: 'Numeric Group Restored',
      groupUrl: 'https://www.facebook.com/groups/987654321',
    },
  });
  assert.equal(restoreRes.status, 200);
  assert.equal(restoreRes.body.data.id, p1Numeric.id);
  assert.equal(restoreRes.body.data.archivedAt, null);
  assert.equal(restoreRes.body.data.groupName, 'Numeric Group Restored');

  // Cannot create a GROUP task under Profile 1 using a group owned strictly by Profile 2!
  const draft = await api(origin, '/api/posts/drafts/1', {
    method: 'PUT',
    token: user.accessToken,
    body: { content: 'Valid group test post', media: [] },
  });
  assert.equal(draft.status, 200);

  const wrongProfileTask = await api(origin, '/api/tasks', {
    token: user.accessToken,
    body: {
      targetType: 'GROUP',
      executionMode: 'MANUAL_GROUP',
      facebookAccountId: acc1Id,
      scheduledAt: null,
      idempotencyKey: `task-wrong-${randomUUID()}`,
      pairs: [{ postId: draft.body.data.id, groupId: p2Group.id }],
    },
  });
  assert.equal(wrongProfileTask.status, 403);
  assert.equal(wrongProfileTask.body.error.code, 'DESTINATION_UNAVAILABLE');

  // Valid profile task + browser claim + browser-result keeps NEEDS_REVIEW (never auto-SUCCESS) and stores concrete detail
  const okTask = await api(origin, '/api/tasks', {
    token: user.accessToken,
    body: {
      targetType: 'GROUP',
      executionMode: 'MANUAL_GROUP',
      facebookAccountId: acc1Id,
      scheduledAt: null,
      idempotencyKey: `task-ok-${randomUUID()}`,
      pairs: [{ postId: draft.body.data.id, groupId: p1Numeric.id }],
    },
  });
  assert.equal(okTask.status, 200);
  const itemId = okTask.body.data.items[0].id as string;

  // Creating many destinations in one request must finish and keep one task per key.
  const tenGroups = await api(origin, '/api/extension/groups-sync', {
    deviceToken,
    body: {
      facebookAccountId: acc1Id,
      rows: Array.from({ length: 10 }, (_, index) => ({
        groupName: `Batch Group ${index + 1}`,
        groupUrl: `https://www.facebook.com/groups/batch-${randomUUID()}`,
        groupUid: null,
      })),
    },
  });
  assert.equal(tenGroups.status, 200);
  const batchGroups = (await api(origin, `/api/groups?facebookAccountId=${acc1Id}`, {
    token: user.accessToken,
  })).body.data.items.filter((group: any) => group.groupName.startsWith('Batch Group '));
  assert.equal(batchGroups.length, 10);
  const batchBody = {
    targetType: 'GROUP',
    executionMode: 'MANUAL_GROUP',
    facebookAccountId: acc1Id,
    scheduledAt: null,
    idempotencyKey: `task-batch-${randomUUID()}`,
    pairs: batchGroups.map((group: any) => ({ postId: draft.body.data.id, groupId: group.id })),
  };
  const batchTask = await api(origin, '/api/tasks', { token: user.accessToken, body: batchBody });
  assert.equal(batchTask.status, 200);
  assert.equal(batchTask.body.data.items.length, 10);
  const retriedBatchTask = await api(origin, '/api/tasks', { token: user.accessToken, body: batchBody });
  assert.equal(retriedBatchTask.status, 200);
  assert.equal(retriedBatchTask.body.data.id, batchTask.body.data.id);

  const claim = await api(origin, `/api/extension/items/${itemId}/browser-claim`, {
    deviceToken,
    body: {},
  });
  assert.equal(claim.status, 200);

  const submitResult = await api(origin, `/api/extension/items/${itemId}/browser-result`, {
    deviceToken,
    body: {
      claim: claim.body.data.claim,
      outcome: 'SUBMITTED',
      reason: 'SUBMISSION_SENT',
      detail: 'Đã bấm Đăng; cần kiểm tra bài thực tế trên nhóm.',
    },
  });
  assert.equal(submitResult.status, 200);

  const fetchedTask = await api(origin, `/api/tasks/${okTask.body.data.id}`, {
    token: user.accessToken,
  });
  assert.equal(fetchedTask.status, 200);
  assert.equal(fetchedTask.body.data.items[0].status, 'NEEDS_REVIEW');
  assert.equal(fetchedTask.body.data.items[0].errorCode, 'BROWSER_RESULT_UNVERIFIED');
  assert.equal(fetchedTask.body.data.items[0].errorMessage, 'Đã bấm Đăng; cần kiểm tra bài thực tế trên nhóm.');
});

test('EXT-04: /api/workspace and /api/extension/tasks return deduplicated media previews across repeated task snapshots without crashing', async () => {
  const user = await registerAndLogin('media-dedup');

  const code = await api(origin, '/api/extension/pairing-code', {
    token: user.accessToken,
    body: {},
  });
  const pair = await api(origin, '/api/extension/pair', {
    body: {
      code: code.body.data.code,
      deviceName: 'Chrome Companion',
      extensionVersion: '1.7.2',
    },
  });
  const deviceToken = pair.body.data.deviceToken as string;

  const prof = await api(origin, '/api/extension/profile-sync', {
    deviceToken,
    body: { displayName: 'Media Dedup Profile', facebookUid: '1000888777' },
  });
  assert.equal(prof.status, 200);
  const accId = prof.body.data.id as string;

  // Seed 2 READY media rows + 15 groups so 1 post with 2 media across 15 items creates 30 repeated snapshots.
  const mediaIds = [randomUUID(), randomUUID()];
  for (const mediaId of mediaIds) {
    await db.mediaFile.create({
      data: {
        id: mediaId,
        userId: user.userId,
        originalName: `img-${mediaId.slice(0, 6)}.png`,
        mimeType: 'image/png',
        sizeBytes: 128,
        mediaType: 'IMAGE',
        storageKey: `${user.userId}/${mediaId}.png`,
        status: 'READY',
      },
    });
  }

  const sync = await api(origin, '/api/extension/groups-sync', {
    deviceToken,
    body: {
      facebookAccountId: accId,
      rows: Array.from({ length: 15 }, (_, idx) => ({
        groupName: `Media Group ${idx + 1}`,
        groupUrl: `https://www.facebook.com/groups/media-dedup-${idx}-${randomUUID()}`,
        groupUid: null,
      })),
    },
  });
  assert.equal(sync.status, 200);

  const groupsList = (await api(origin, `/api/groups?facebookAccountId=${accId}`, {
    token: user.accessToken,
  })).body.data.items;
  assert.equal(groupsList.length, 15);

  const draft = await api(origin, '/api/posts/drafts/1', {
    method: 'PUT',
    token: user.accessToken,
    body: {
      content: 'Post with repeated media across 15 groups',
      media: mediaIds.map((id) => ({ id })),
    },
  });
  assert.equal(draft.status, 200);

  const taskRes = await api(origin, '/api/tasks', {
    token: user.accessToken,
    body: {
      targetType: 'GROUP',
      executionMode: 'MANUAL_GROUP',
      facebookAccountId: accId,
      scheduledAt: null,
      idempotencyKey: `media-dedup-${randomUUID()}`,
      pairs: groupsList.map((g: any) => ({ postId: draft.body.data.id, groupId: g.id })),
    },
  });
  assert.equal(taskRes.status, 200);
  assert.equal(taskRes.body.data.items.length, 15);

  const wsRes = await api(origin, '/api/workspace', { token: user.accessToken });
  assert.equal(wsRes.status, 200);
  const wsTask = wsRes.body.data.tasks.find((t: any) => t.id === taskRes.body.data.id);
  assert.equal(wsTask.items.length, 15);
  assert.equal(wsTask.items[0].mediaSnapshots.length, 2);

  const extTasksRes = await api(origin, '/api/extension/tasks', { deviceToken });
  assert.equal(extTasksRes.status, 200);
  const extTask = extTasksRes.body.data.find((t: any) => t.id === taskRes.body.data.id);
  assert.equal(extTask.items.length, 15);
  assert.equal(extTask.items[0].mediaSnapshots.length, 2);
});
