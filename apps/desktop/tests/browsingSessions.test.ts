import assert from 'node:assert/strict';
import test from 'node:test';
import { BrowsingSessions } from '../src/browsingSessions.ts';

const options = { minutes: 5, mode: 'feed' as const, allowLikes: true };
async function until(predicate: () => boolean) {
  for (let n = 0; n < 200; n++) {
    if (predicate()) return;
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.fail('Session did not reach expected state');
}

test('finishes on time, spaces likes at least a minute apart, and caps at three', async () => {
  let now = 0;
  let closed = 0;
  const likes: number[] = [];
  const manager = new BrowsingSessions({
    canStart: () => {}, now: () => now, wait: async ms => { now += ms; },
    open: async () => ({
      step: async like => { if (like) likes.push(now); return { liked: like, watching: false }; },
      close: async () => { closed++; },
    }),
  });
  manager.start('A', { ...options, minutes: 10 });
  await until(() => manager.getStatuses()[0].status === 'completed');
  assert.equal(now, 600000);
  assert.equal(closed, 1);
  assert.equal(likes.length, 3);
  assert.ok(likes[0] >= 60000);
  assert.ok(likes.slice(1).every((time, i) => time - likes[i] >= 60000));
});

test('never requests a like when disabled and waits longer for videos', async () => {
  let now = 0;
  const waits: number[] = [];
  const manager = new BrowsingSessions({
    canStart: () => {}, now: () => now,
    wait: async ms => { now += ms; waits.push(ms); },
    open: async () => ({ step: async like => { assert.equal(like, false); return { liked: false, watching: true }; }, close: async () => {} }),
  });
  manager.start('A', { ...options, minutes: 1, allowLikes: false });
  await until(() => manager.getStatuses()[0].status === 'completed');
  assert.deepEqual(waits, [25000, 25000, 10000]);
});

test('stop interrupts a viewing wait, closes its page, and keeps another profile independent', async () => {
  const closed: string[] = [];
  const manager = new BrowsingSessions({
    canStart: () => {},
    open: async id => ({ step: async () => ({ liked: false, watching: true }), close: async () => { closed.push(id); } }),
  });
  try {
    manager.start('A', options);
    manager.start('B', options);
    assert.throws(() => manager.start('A', options), /đang lướt/);
    await until(() => manager.getStatuses().every(status => status.steps > 0));
    await manager.stop('A');
    assert.equal(manager.getStatuses().find(status => status.accountId === 'A')?.status, 'stopped');
    assert.equal(manager.isActive('B'), true);
    assert.deepEqual(closed, ['A']);
  } finally { await manager.stopAll(); }
  assert.equal(manager.isActive('B'), false);
  assert.deepEqual(closed, ['A', 'B']);
});

test('validates options and prevents launch when posting owns the browser', () => {
  const manager = new BrowsingSessions({ canStart: () => { throw Error('Posting'); }, open: async () => { throw Error('Must not launch'); } });
  for (const minutes of [0, 61, NaN, 1.5]) assert.throws(() => manager.start('A', { ...options, minutes }), /thời lượng/);
  assert.throws(() => manager.start('A', options), /Posting/);
  assert.deepEqual(manager.getStatuses(), []);
});

test('a login/checkpoint failure stops the session and releases its page', async () => {
  let closed = false;
  const manager = new BrowsingSessions({
    canStart: () => {}, open: async () => ({ step: async () => { throw Error('Yêu cầu xác minh'); }, close: async () => { closed = true; } }),
  });
  manager.start('A', options);
  await until(() => closed);
  assert.equal(manager.getStatuses()[0].status, 'error');
  assert.match(manager.getStatuses()[0].message, /xác minh/);
});

test('stops while opening without running a later step', async () => {
  const manager = new BrowsingSessions({
    canStart: () => {}, open: async (_id, _mode, signal) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(Error('Aborted')), { once: true });
    }),
  });
  manager.start('A', options);
  await manager.stop('A');
  assert.equal(manager.getStatuses()[0].status, 'stopped');
});
