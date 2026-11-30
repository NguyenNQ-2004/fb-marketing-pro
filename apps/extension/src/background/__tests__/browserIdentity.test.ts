import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readBrowserIdentity } from '../browserIdentity';

function mockBrowser(userId: string | null, session: string | null, tabs: any[] = [], name = '') {
  let opened = 0;
  (globalThis as any).chrome = {
    cookies: {
      get: async ({ name: cookieName }: { name: string }) =>
        cookieName === 'c_user'
          ? userId === null ? null : { value: userId }
          : session === null ? null : { value: session },
    },
    tabs: {
      query: async () => tabs,
      create: async () => { opened++; throw Error('Must not open Facebook'); },
    },
    scripting: { executeScript: async () => [{ result: name }] },
  };
  return () => opened;
}

test('detects the account without opening a tab or returning session cookies', async () => {
  const opened = mockBrowser('123456789', 'private-session');
  const result = await readBrowserIdentity();
  assert.deepEqual(result, {
    displayName: 'Facebook #123456789',
    facebookUid: '123456789',
    profileUrl: 'https://www.facebook.com/profile.php?id=123456789',
  });
  assert.equal(opened(), 0);
  assert.equal(JSON.stringify(result).includes('private-session'), false);
});

test('requires both identity and session cookies', async () => {
  mockBrowser('123456789', null);
  await assert.rejects(readBrowserIdentity(), /Facebook/);
  mockBrowser(null, 'private-session');
  await assert.rejects(readBrowserIdentity(), /Facebook/);
});

test('reads the name only from a tab with the same UID', async () => {
  mockBrowser('123456789', 'private-session', [{ id: 7, url: 'https://www.facebook.com/profile.php?id=999' }], 'Wrong person');
  assert.equal((await readBrowserIdentity()).displayName, 'Facebook #123456789');
  mockBrowser('123456789', 'private-session', [{ id: 8, url: 'https://www.facebook.com/profile.php?id=123456789' }], 'Current person');
  assert.equal((await readBrowserIdentity()).displayName, 'Current person');
});

test('reads displayName and valid fbcdn avatarUrl when present on own tab', async () => {
  const avatar = 'https://scontent.fhan2-1.fna.fbcdn.net/v/t39.30808-1/avatar.jpg';
  (globalThis as any).chrome = {
    cookies: {
      get: async ({ name: cookieName }: { name: string }) =>
        cookieName === 'c_user' ? { value: '123456789' } : { value: 'private-session' },
    },
    tabs: {
      query: async () => [{ id: 8, url: 'https://www.facebook.com/profile.php?id=123456789' }],
      create: async () => { throw Error('Should use open tab'); },
    },
    scripting: {
      executeScript: async () => [{ result: { displayName: 'Lý Hường', avatarUrl: avatar } }],
    },
  };
  const result = await readBrowserIdentity();
  assert.deepEqual(result, {
    displayName: 'Lý Hường',
    facebookUid: '123456789',
    profileUrl: 'https://www.facebook.com/profile.php?id=123456789',
    avatarUrl: avatar,
  });
});
