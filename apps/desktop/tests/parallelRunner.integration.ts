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

function fixture() {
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
        goto: async (next: string) => { url = next; }, waitForTimeout: async () => {}, close: async () => {},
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

test('runs only two accounts, keeps payloads isolated, and fills a freed slot fairly', async () => {
  const f = fixture();
  try {
    await f.runner.startQueue('A', { parallelTaskIds: f.taskIds, minutes: 1, antiSpamEnabled: false });
    await until(() => f.calls.length === 2);
    expect(f.calls.map(call => call.account)).toEqual(['A', 'B']);
    expect(f.runner.activeAttempts.size).toBe(2);
    for (const call of f.calls) {
      expect(call.args.text).toBe(`${call.account} content`);
      expect(call.args.media[0].name).toBe(`${call.account}.jpg`);
      expect(Buffer.from(call.args.media[0].base64, 'base64').toString()).toBe(`image-${call.account}`);
    }
    f.calls[0].finish();
    await until(() => f.calls.length === 3);
    expect(f.calls[2].account).toBe('C');
    expect(f.runner.activeAttempts.size).toBe(2);
    const due = f.store.getRunnerSettings().queue.accountNextDueAt!;
    expect(due.A).toBeGreaterThan(Date.now());
    f.calls[1].finish(); f.calls[2].finish();
    await until(() => f.runner.activeAttempts.size === 0);
    expect(f.calls.length).toBe(3); // Each account is cooling down, not posting again immediately.
    f.store.saveRunnerSettings({ queue: { ...f.store.getRunnerSettings().queue, nextDueAt: null, accountNextDueAt: {} } });
    await f.runner.resumeQueueIfDue();
    await until(() => f.calls.length === 5);
    f.calls[3].finish();
    await until(() => f.calls.length === 6);
    expect(f.calls[5].account).toBe('C');
    f.calls[4].finish(); f.calls[5].finish();
    await until(() => !f.store.getRunnerSettings().queue.active);
    expect(f.store.loadWorkspace()!.tasks.flatMap(task => task.items).every(item => item.status === 'NEEDS_REVIEW')).toBe(true);
    expect(new Set(f.calls.map(call => call.url)).size).toBe(6);
  } finally { await f.cleanup(); }
});

test('stop cancels both accounts and resume does not resend finished groups', async () => {
  const f = fixture();
  try {
    await f.runner.startQueue('A', { parallelTaskIds: f.taskIds });
    await until(() => f.calls.length === 2);
    await f.runner.stopQueue();
    expect([...f.runner.activeAttempts.values()].every((attempt: any) => attempt.cancelled)).toBe(true);
    f.calls[0].finish(); f.calls[1].finish();
    await until(() => f.runner.activeAttempts.size === 0);
    expect(f.calls.length).toBe(2);
    await f.runner.startQueue('A', { parallelTaskIds: f.taskIds });
    await until(() => f.calls.length === 4);
    expect(f.calls[2].url).toEndWith('/6502');
    expect(f.calls[3].url).toEndWith('/6602');
  } finally { await f.cleanup(); }
});

test('a login/restriction warning stops the whole batch without dispatching a third account', async () => {
  const f = fixture();
  try {
    await f.runner.startQueue('A', { parallelTaskIds: f.taskIds });
    await until(() => f.calls.length === 2);
    f.calls[0].fail('AUTH_REQUIRED:Simulated login warning');
    await until(() => Boolean(f.store.getRunnerSettings().safetyLock?.locked));
    expect(f.store.getRunnerSettings().queue.active).toBe(false);
    expect(f.calls.length).toBe(2);
    expect(f.runner.activeAttempts.get('B').cancelled).toBe(true);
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
    await until(() => f.calls.length === 2);
    expect(f.store.loadWorkspace()!.tasks[0].items[0].status).toBe('NEEDS_REVIEW');
    expect(f.calls[0].url).toEndWith('/6502');
  } finally { await f.cleanup(); }
});

test('a stopped submission with an uncertain result remains reviewable instead of being retried', async () => {
  const f = fixture();
  try {
    await f.runner.startQueue('A', { parallelTaskIds: f.taskIds });
    await until(() => f.calls.length === 2);
    await f.runner.stopQueue();
    f.calls[0].fail('SUBMISSION_SENT:Clicked Post before stopping');
    await until(() => !f.runner.activeAttempts.has('A'));
    expect(f.store.loadWorkspace()!.tasks[0].items[0].status).toBe('NEEDS_REVIEW');
    expect(f.calls.length).toBe(2);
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

test('waits for every profile to finish before resting and restarting the whole next round', async () => {
  const f = fixture();
  try {
    const workspace = f.store.loadWorkspace()!;
    workspace.tasks[0].items = workspace.tasks[0].items.slice(0, 1);
    f.store.saveWorkspace(workspace);
    await f.runner.startQueue('A', { parallelTaskIds: ['A', 'B'], minutes: 3, antiSpamEnabled: false, loopEnabled: true, loopDelayMinutes: 2 });
    await until(() => f.calls.length === 2);
    f.calls[0].finish();
    await until(() => !f.runner.activeAttempts.has('A') && !f.runner.finalizingTasks.has('A'));
    expect(f.calls.length).toBe(2); // A waits for B, and never starts its own new round.
    expect(f.store.getRunnerSettings().queue.waitingNextRound).toBe(false);
    f.calls[1].finish();
    await until(() => f.runner.activeAttempts.size === 0 && f.runner.finalizingTasks.size === 0);
    expect(f.store.getRunnerSettings().queue.accountNextDueAt!.B - Date.now()).toBeGreaterThan(175000);
    f.store.saveRunnerSettings({ queue: { ...f.store.getRunnerSettings().queue, nextDueAt: null, accountNextDueAt: {} } });
    await f.runner.resumeQueueIfDue();
    await until(() => f.calls.length === 3);
    expect(f.calls[2].account).toBe('B');
    f.calls[2].finish();
    await until(() => f.store.getRunnerSettings().queue.waitingNextRound);
    expect(f.store.getRunnerSettings().queue.loopRound).toBe(2);
    expect(f.store.loadWorkspace()!.tasks.length).toBe(3); // No next-round posts created during the first round.
    f.store.saveRunnerSettings({ queue: { ...f.store.getRunnerSettings().queue, nextDueAt: Date.now() - 1 } });
    await f.runner.resumeQueueIfDue();
    await until(() => f.calls.length === 5);
    expect(f.calls.slice(3).map(call => call.account)).toEqual(['A', 'B']);
    expect(f.store.getRunnerSettings().queue.waitingNextRound).toBe(false);
    expect(f.store.loadWorkspace()!.tasks.length).toBe(5);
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
    await until(() => f.calls.length === 2);
    expect(f.calls[0].url).toBe(f.calls[1].url);
    expect(f.calls[0].args.text).toBe('A content');
    expect(f.calls[1].args.text).toBe('B content');
    expect(f.calls[0].args.media[0].name).toBe('A.jpg');
    expect(f.calls[1].args.media[0].name).toBe('B.jpg');
  } finally { await f.cleanup(); }
});
