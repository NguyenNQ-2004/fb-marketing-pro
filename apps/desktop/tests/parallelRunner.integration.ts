import { test, expect } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DesktopStore } from '../src/store';
import { DesktopBrowserRunner } from '../src/browserRunner';
import { BrowsingSessions } from '../src/browsingSessions';

async function until(predicate: () => boolean) {
  for (let index = 0; index < 100; index++) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  throw Error('Timed out waiting for the simulated runner');
}

function fixture(closePage?: () => Promise<void>) {
  const directory = mkdtempSync(path.join(tmpdir(), 'fb-parallel-test-'));
  const store = new DesktopStore(directory);
  const taskIds = ['A', 'B', 'C'];
  const workspace: any = { users: [], plans: [], subscriptions: [], accounts: [], groups: [], posts: [], tasks: [], pages: [], collections: [], collectionItems: [], devices: [], orders: [], auditLogs: [] };
  for (const id of taskIds) {
    workspace.accounts.push({ id, userId: 'test', facebookUid: String(id.charCodeAt(0)), status: 'UNVERIFIED', connectionType: 'MANUAL_PROFILE' });
    const items = [1, 2].map(number => {
      const groupId = `${id}-${number}`;
      const groupUid = String(id.charCodeAt(0) * 100 + number);
      workspace.groups.push({ id: groupId, facebookAccountId: id, groupUrl: `https://www.facebook.com/groups/${groupUid}`, groupUid });
      return { id: groupId, taskId: id, groupId, status: 'WAITING_CONFIRMATION', contentSnapshot: `${id} content`, destinationUrlSnapshot: `https://www.facebook.com/groups/${groupUid}`, mediaSnapshots: [{ id: `image-${id}`, originalName: `${id}.jpg`, mimeType: 'image/jpeg', sortOrder: 0 }] };
    });
    workspace.tasks.push({ id, userId: 'test', facebookAccountId: id, targetType: 'GROUP', executionMode: 'MANUAL_GROUP', scheduledAt: null, status: 'WAITING_CONFIRMATION', items });
  }
  store.saveWorkspace(workspace);
  (store as any).readMediaBytes = (media: any) => ({ bytes: Buffer.from(media.id), originalName: media.originalName, mimeType: media.mimeType });
  const calls: Array<{ account: string; url: string; args: any; finish: () => void; fail: (message: string) => void }> = [];
  const runner = new DesktopBrowserRunner(store, () => {}) as any;
  runner.getOrLaunchContext = async (account: string) => ({
    cookies: async () => [{ name: 'c_user', value: String(account.charCodeAt(0)), domain: '.facebook.com', path: '/' }],
    newPage: async () => {
      let url = 'about:blank';
      return {
        goto: async (next: string) => { url = next; }, waitForTimeout: async () => {}, close: async () => { await closePage?.(); },
        evaluate: async (fn: Function, args: any) => {
          if (fn.name !== 'runFacebookGroupPostInPage') return false;
          return new Promise((resolve, reject) => calls.push({ account, url, args, finish: () => resolve({ submitted: true, settled: true }), fail: message => reject(Error(message)) }));
        },
      };
    },
  });
  return {
    store, runner, calls, taskIds,
    async cleanup() {
      await runner.stopQueue();
      calls.forEach(call => call.finish());
      await until(() => runner.activeAttempts.size === 0 && runner.finalizingTasks.size === 0);
      await runner.shutdown();
      if (path.dirname(path.resolve(directory)) !== path.resolve(tmpdir()) || !path.basename(directory).startsWith('fb-parallel-test-')) throw Error('Unexpected test directory');
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

test('posting stops browsing first, and browsing cannot start during posting', async () => {
  const f = fixture();
  const original = f.runner.browsing;
  let closed = false;
  try {
    const sessions = new BrowsingSessions({
      canStart: () => {},
      open: async () => ({ step: async () => ({ liked: false, watching: false }), close: async () => { closed = true; } }),
    });
    f.runner.browsing = sessions;
    sessions.start('A', { minutes: 5, mode: 'feed', allowLikes: false });
    await until(() => sessions.getStatuses()[0].steps > 0);
    await f.runner.startQueue('A');
    await until(() => f.calls.length === 1);
    expect(closed).toBe(true);
    expect(sessions.getStatuses()[0].status).toBe('stopped');
    f.runner.browsing = original;
    expect(() => f.runner.startBrowsing('A', { minutes: 5, mode: 'feed', allowLikes: false })).toThrow('Hãy dừng hàng đợi');
  } finally { f.runner.browsing = original; await f.cleanup(); }
});

async function idle(f: ReturnType<typeof fixture>) {
  await until(() => f.runner.activeAttempts.size === 0 && f.runner.finalizingTasks.size === 0);
}

async function advanceGap(f: ReturnType<typeof fixture>) {
  f.store.saveRunnerSettings({ queue: { ...f.store.getRunnerSettings().queue, nextDueAt: Date.now() - 1, accountNextDueAt: {} } });
  await f.runner.resumeQueueIfDue();
}

test('posts A1, B1, C1, A2, B2, C2 one at a time with a full shared five-minute gap', async () => {
  const f = fixture();
  try {
    await f.runner.startQueue('A', { parallelTaskIds: f.taskIds, minutes: 5, antiSpamEnabled: false });
    for (let index = 0; index < 6; index++) {
      await until(() => f.calls.length === index + 1);
      expect(f.runner.activeAttempts.size).toBe(1);
      const call = f.calls[index];
      expect(call.account).toBe(['A', 'B', 'C'][index % 3]);
      expect(call.args.text).toBe(`${call.account} content`);
      expect(call.args.media[0].name).toBe(`${call.account}.jpg`);
      expect(Buffer.from(call.args.media[0].base64, 'base64').toString()).toBe(`image-${call.account}`);
      // Even a dispatch request while this post is unfinished cannot start B/C.
      f.runner.dispatchAccountQueue();
      expect(f.calls.length).toBe(index + 1);
      const finishedAt = Date.now();
      call.finish();
      await idle(f);
      expect(f.calls.length).toBe(index + 1);
      if (index < 5) {
        expect(f.store.getRunnerSettings().queue.nextDueAt!).toBeGreaterThanOrEqual(finishedAt + 300000);
        f.runner.dispatchAccountQueue();
        expect(f.calls.length).toBe(index + 1);
        await advanceGap(f);
      }
    }
    await until(() => !f.store.getRunnerSettings().queue.active);
    expect(f.store.loadWorkspace()!.tasks.flatMap(task => task.items).every(item => item.status === 'NEEDS_REVIEW')).toBe(true);
    expect(new Set(f.calls.map(call => call.url)).size).toBe(6);
  } finally { await f.cleanup(); }
});

test('does not count the gap or start another account until the previous tab finishes closing', async () => {
  let closing = false;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const f = fixture(async () => { closing = true; await gate; });
  try {
    await f.runner.startQueue('A', { parallelTaskIds: f.taskIds, minutes: 5 });
    await until(() => f.calls.length === 1);
    f.calls[0].finish();
    await until(() => closing);
    f.runner.dispatchAccountQueue();
    expect(f.calls.length).toBe(1);
    expect(f.runner.activeAttempts.size).toBe(1);
    const closedAt = Date.now();
    release();
    await idle(f);
    expect(f.store.getRunnerSettings().queue.nextDueAt!).toBeGreaterThanOrEqual(closedAt + 300000);
  } finally { release(); await f.cleanup(); }
});

test('a saved shared gap survives stop/resume and skips to the next account', async () => {
  const f = fixture();
  try {
    await f.runner.startQueue('A', { parallelTaskIds: f.taskIds, minutes: 5 });
    await until(() => f.calls.length === 1);
    f.calls[0].finish();
    await idle(f);
    const deadline = f.store.getRunnerSettings().queue.nextDueAt;
    await f.runner.stopQueue();
    expect(new DesktopStore(f.store.baseDir).getRunnerSettings().queue.nextDueAt).toBe(deadline);
    await f.runner.startQueue('A', { parallelTaskIds: f.taskIds, minutes: 5 });
    await f.runner.resumeQueueIfDue();
    expect(f.calls.length).toBe(1);
    expect(f.store.getRunnerSettings().queue.nextDueAt).toBe(deadline);
    await advanceGap(f);
    await until(() => f.calls.length === 2);
    expect(f.calls[1].account).toBe('B');
  } finally { await f.cleanup(); }
});

test('respects old per-account cooldowns when recovering a saved batch', async () => {
  const f = fixture();
  try {
    const deadline = Date.now() + 300000;
    f.store.saveRunnerSettings({ queue: { ...f.store.getRunnerSettings().queue, active: true, parallelTaskIds: f.taskIds, accountCursor: 'A', nextDueAt: null, accountNextDueAt: { A: deadline - 10000, B: deadline } } });
    f.runner.dispatchAccountQueue();
    expect(f.calls.length).toBe(0);
    expect(f.store.getRunnerSettings().queue.nextDueAt).toBe(deadline);
  } finally { await f.cleanup(); }
});

test('stop cancels the active account and resume keeps both cursor and shared gap', async () => {
  const f = fixture();
  try {
    await f.runner.startQueue('A', { parallelTaskIds: f.taskIds });
    await until(() => f.calls.length === 1);
    await f.runner.stopQueue();
    expect([...f.runner.activeAttempts.values()].every((attempt: any) => attempt.cancelled)).toBe(true);
    f.calls[0].finish();
    await idle(f);
    expect(f.calls.length).toBe(1);
    await f.runner.startQueue('A', { parallelTaskIds: f.taskIds });
    expect(f.calls.length).toBe(1);
    expect(f.store.getRunnerSettings().queue.nextDueAt!).toBeGreaterThan(Date.now());
    await advanceGap(f);
    await until(() => f.calls.length === 2);
    expect(f.calls[1].account).toBe('B');
    expect(f.calls[1].url).toEndWith('/6601');
  } finally { await f.cleanup(); }
});

test('a login/restriction warning stops the batch without starting the next account', async () => {
  const f = fixture();
  try {
    await f.runner.startQueue('A', { parallelTaskIds: f.taskIds });
    await until(() => f.calls.length === 1);
    f.calls[0].fail('AUTH_REQUIRED:Simulated login warning');
    await until(() => Boolean(f.store.getRunnerSettings().safetyLock?.locked));
    expect(f.store.getRunnerSettings().queue.active).toBe(false);
    expect(f.calls.length).toBe(1);
  } finally { await f.cleanup(); }
});

test('restart recovery marks interrupted items for review and resumes only untouched groups', async () => {
  const f = fixture();
  try {
    const workspace = f.store.loadWorkspace()!;
    workspace.tasks[0].items[0].status = 'PROCESSING';
    f.store.saveWorkspace(workspace);
    f.store.saveRunnerSettings({ queue: { ...f.store.getRunnerSettings().queue, active: true, parallelTaskIds: f.taskIds, taskId: 'A' } });
    await f.runner.resumeQueueIfDue();
    await until(() => f.calls.length === 1);
    expect(f.store.loadWorkspace()!.tasks[0].items[0].status).toBe('NEEDS_REVIEW');
    expect(f.calls[0].url).toEndWith('/6502');
  } finally { await f.cleanup(); }
});

test('a stopped submission with an uncertain result remains reviewable instead of being retried', async () => {
  const f = fixture();
  try {
    await f.runner.startQueue('A', { parallelTaskIds: f.taskIds });
    await until(() => f.calls.length === 1);
    await f.runner.stopQueue();
    f.calls[0].fail('SUBMISSION_SENT:Clicked Post before stopping');
    await until(() => !f.runner.activeAttempts.has('A'));
    expect(f.store.loadWorkspace()!.tasks[0].items[0].status).toBe('NEEDS_REVIEW');
    expect(f.calls.length).toBe(1);
  } finally { await f.cleanup(); }
});

test('rejects duplicate Facebook identities and preserves the ordinary single-account queue', async () => {
  const f = fixture();
  try {
    const workspace = f.store.loadWorkspace()!;
    workspace.accounts[1].facebookUid = workspace.accounts[0].facebookUid;
    f.store.saveWorkspace(workspace);
    await expect(f.runner.startQueue('A', { parallelTaskIds: f.taskIds })).rejects.toThrow('cùng tài khoản');
    expect(f.calls.length).toBe(0);
    await f.runner.startQueue('A', { loopEnabled: false });
    await until(() => f.calls.length === 1);
    expect(f.store.getRunnerSettings().queue.parallelTaskIds).toBeUndefined();
    expect(f.calls[0].account).toBe('A');
    f.calls[0].finish();
    await until(() => f.runner.activeAttempts.size === 0);
    expect(f.calls.length).toBe(1);
  } finally { await f.cleanup(); }
});

test('A repeats its first group in its own slot while B and C continue their unfinished lists', async () => {
  const f = fixture();
  try {
    const workspace = f.store.loadWorkspace()!;
    workspace.tasks[0].items = workspace.tasks[0].items.slice(0, 1);
    f.store.saveWorkspace(workspace);
    await f.runner.startQueue('A', { parallelTaskIds: f.taskIds, minutes: 5, antiSpamEnabled: false, loopEnabled: true, loopDelayMinutes: 30 });
    for (let index = 0; index < 9; index++) {
      await until(() => f.calls.length === index + 1);
      expect(f.calls[index].account).toBe(['A', 'B', 'C'][index % 3]);
      expect(f.runner.activeAttempts.size).toBe(1);
      if (index === 3) {
        // Only A has restarted. B and C retain both their task IDs and group progress.
        const queue = f.store.getRunnerSettings().queue;
        expect(queue.parallelTaskIds![1]).toBe('B');
        expect(queue.parallelTaskIds![2]).toBe('C');
        expect(queue.accountRounds![queue.parallelTaskIds![0]]).toBe(2);
        expect(f.calls[3].url).toBe(f.calls[0].url);
        expect(f.calls[3].args.media).toEqual(f.calls[0].args.media);
      }
      f.calls[index].finish();
      await idle(f);
      expect(f.store.getRunnerSettings().queue.waitingNextRound).toBe(false);
      const wait = f.store.getRunnerSettings().queue.nextDueAt! - Date.now();
      expect(wait).toBeGreaterThan(295000);
      expect(wait).toBeLessThanOrEqual(300000); // Ignore obsolete 30-minute shared-round rest.
      if (index < 8) await advanceGap(f);
    }
    expect(f.calls.filter(call => call.account === 'A').map(call => call.url)).toEqual([f.calls[0].url, f.calls[0].url, f.calls[0].url]);
    expect(f.calls[4].url).toEndWith('/6602');
    expect(f.calls[5].url).toEndWith('/6702');
    expect(f.calls[7].url).toEndWith('/6601');
    expect(f.calls[8].url).toEndWith('/6701');
    expect(f.store.getRunnerSettings().queue.active).toBe(true);
  } finally { await f.cleanup(); }
});

test('turning repeat off finishes the remaining lists without restarting an exhausted profile', async () => {
  const f = fixture();
  try {
    const workspace = f.store.loadWorkspace()!;
    workspace.tasks[0].items = workspace.tasks[0].items.slice(0, 1);
    f.store.saveWorkspace(workspace);
    await f.runner.startQueue('A', { parallelTaskIds: ['A', 'B'], minutes: 5, loopEnabled: true });
    await until(() => f.calls.length === 1);
    f.calls[0].finish(); await idle(f);
    await f.runner.setLoopConfig(false, 30);
    for (let index = 1; index < 3; index++) {
      await advanceGap(f);
      await until(() => f.calls.length === index + 1);
      expect(f.calls[index].account).toBe('B');
      f.calls[index].finish(); await idle(f);
    }
    expect(f.store.getRunnerSettings().queue.active).toBe(false);
    expect(f.store.loadWorkspace()!.tasks.length).toBe(3);
  } finally { await f.cleanup(); }
});

test('stopping during repeat preparation cannot post or create duplicate rounds on resume', async () => {
  const f = fixture();
  let release!: () => void;
  let preparing = false;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const clone = f.runner.cloneTaskForNextRound.bind(f.runner);
  f.runner.cloneTaskForNextRound = async (...args: any[]) => { preparing = true; await gate; return clone(...args); };
  try {
    const workspace = f.store.loadWorkspace()!;
    workspace.tasks[0].items = workspace.tasks[0].items.slice(0, 1);
    workspace.tasks[1].items = workspace.tasks[1].items.slice(0, 1);
    f.store.saveWorkspace(workspace);
    await f.runner.startQueue('A', { parallelTaskIds: ['A', 'B'], minutes: 5, loopEnabled: true });
    await until(() => f.calls.length === 1);
    f.calls[0].finish(); await idle(f); await advanceGap(f);
    await until(() => f.calls.length === 2);
    f.calls[1].finish(); await idle(f); await advanceGap(f);
    await until(() => preparing);
    f.runner.dispatchAccountQueue(); f.runner.dispatchAccountQueue();
    await f.runner.stopQueue(); release();
    await until(() => !f.runner.accountRoundPreparation);
    expect(f.calls.length).toBe(2);
    expect(f.store.getRunnerSettings().queue.parallelTaskIds).toEqual(['A', 'B']);
    await f.runner.startQueue('A', { parallelTaskIds: ['A', 'B'], loopEnabled: true });
    await until(() => f.calls.length === 3);
    expect(f.calls[2].account).toBe('A');
    expect(f.store.loadWorkspace()!.tasks.filter(task => task.idempotencyKey === 'account-round-A').length).toBe(1);
  } finally { release(); await f.cleanup(); }
});

test('a saved old synchronized round resumes by cloning only the next profile', async () => {
  const f = fixture();
  try {
    const workspace = f.store.loadWorkspace()!;
    for (const task of workspace.tasks) {
      task.status = 'NEEDS_REVIEW';
      for (const item of task.items) item.status = 'NEEDS_REVIEW';
    }
    f.store.saveWorkspace(workspace);
    f.store.saveRunnerSettings({ queue: { ...f.store.getRunnerSettings().queue, active: true, loopEnabled: true, parallelTaskIds: f.taskIds, accountCursor: 'C', waitingNextRound: true, nextDueAt: Date.now() - 1 } });
    await f.runner.resumeQueueIfDue();
    await until(() => f.calls.length === 1);
    expect(f.calls[0].account).toBe('A');
    const queue = f.store.getRunnerSettings().queue;
    expect(queue.waitingNextRound).toBe(false);
    expect(queue.parallelTaskIds![1]).toBe('B');
    expect(queue.parallelTaskIds![2]).toBe('C');
    expect(f.store.loadWorkspace()!.tasks.length).toBe(4);
    expect(new DesktopStore(f.store.baseDir).getRunnerSettings().queue.accountRounds).toEqual(queue.accountRounds);
  } finally { await f.cleanup(); }
});

test('profile composer preferences persist separately without changing its proxy', async () => {
  const f = fixture();
  try {
    f.store.setAccountConfig('A', { proxyUrl: 'http://127.0.0.1:9999' });
    const settings = { activeSlotNumber: 2, selectedDraftIds: ['A-post'], groupIdsByDraftId: { 'A-post': ['A-1'] }, pageIdsByDraftId: {}, postDelayMinutes: 7, antiSpamEnabled: true, loopEnabled: false, loopDelayMinutes: 10, groupSearch: 'A', activeCollectionId: 'ALL', approvalFilter: 'ALL' as const, showExtraSlots: true };
    f.store.setAccountConfig('A', { composerSettings: settings });
    const reopened = new DesktopStore(f.store.baseDir).getAccountConfigs();
    expect(reopened.A.composerSettings).toEqual(settings);
    expect(reopened.A.proxyUrl).toBe('http://127.0.0.1:9999');
    expect(reopened.B?.composerSettings).toBeUndefined();
  } finally { await f.cleanup(); }
});

test('different Facebook accounts can post their separate content/images to the same group', async () => {
  const f = fixture();
  try {
    const workspace = f.store.loadWorkspace()!;
    const first = workspace.groups.find(group => group.id === 'A-1')!;
    const second = workspace.groups.find(group => group.id === 'B-1')!;
    second.groupUrl = first.groupUrl; second.groupUid = first.groupUid;
    workspace.tasks[1].items[0].destinationUrlSnapshot = first.groupUrl;
    f.store.saveWorkspace(workspace);
    await f.runner.startQueue('A', { parallelTaskIds: ['A', 'B'] });
    await until(() => f.calls.length === 1);
    f.calls[0].finish();
    await idle(f);
    await advanceGap(f);
    await until(() => f.calls.length === 2);
    expect(f.calls[0].url).toBe(f.calls[1].url);
    expect(f.calls[0].args.text).toBe('A content');
    expect(f.calls[1].args.text).toBe('B content');
    expect(f.calls[0].args.media[0].name).toBe('A.jpg');
    expect(f.calls[1].args.media[0].name).toBe('B.jpg');
  } finally { await f.cleanup(); }
});
