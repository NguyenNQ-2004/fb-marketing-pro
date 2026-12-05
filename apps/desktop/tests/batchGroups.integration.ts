import { test, expect } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DesktopStore } from '../src/store';
import { DesktopBrowserRunner } from '../src/browserRunner';

async function until(predicate: () => boolean, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('Timed out waiting for simulated batch runner');
}

function createBatchFixture(groupCount = 12) {
  const directory = mkdtempSync(path.join(tmpdir(), 'fb-batch-groups-test-'));
  const store = new DesktopStore(directory);
  const items = Array.from({ length: groupCount }, (_, index) => {
    const num = index + 1;
    const groupId = `g-${num}`;
    const groupUid = String(10000 + num);
    return {
      group: {
        id: groupId,
        facebookAccountId: 'acc-1',
        groupUrl: `https://www.facebook.com/groups/${groupUid}`,
        groupUid,
      },
      item: {
        id: `item-${num}`,
        taskId: 'task-1',
        groupId,
        status: 'WAITING_CONFIRMATION',
        contentSnapshot: `Bài số ${num}`,
        destinationUrlSnapshot: `https://www.facebook.com/groups/${groupUid}`,
        mediaSnapshots: [],
      },
    };
  });

  store.saveWorkspace({
    users: [],
    plans: [],
    subscriptions: [],
    accounts: [{ id: 'acc-1', userId: 'u1', facebookUid: '999', status: 'UNVERIFIED', connectionType: 'MANUAL_PROFILE' } as any],
    groups: items.map((entry) => entry.group),
    posts: [],
    tasks: [
      {
        id: 'task-1',
        userId: 'u1',
        facebookAccountId: 'acc-1',
        targetType: 'GROUP',
        executionMode: 'MANUAL_GROUP',
        scheduledAt: null,
        status: 'WAITING_CONFIRMATION',
        items: items.map((entry) => entry.item),
      } as any,
    ],
    pages: [],
    collections: [],
    collectionItems: [],
    devices: [],
    orders: [],
    auditLogs: [],
  });

  const calls: Array<{ url: string; finish: () => void; fail: (message: string) => void }> = [];
  const runner = new DesktopBrowserRunner(store, () => {}) as any;
  runner.batchStaggerMs = 0;

  const fakeCtx = {
    cookies: async () => [{ name: 'c_user', value: '999', domain: '.facebook.com', path: '/' }],
    newPage: async () => {
      let url = 'about:blank';
      return {
        goto: async (next: string) => {
          url = next;
        },
        waitForTimeout: async () => {},
        close: async () => {},
        evaluate: async (fn: Function) => {
          if (fn.name !== 'runFacebookGroupPostInPage') return false;
          return new Promise((resolve, reject) =>
            calls.push({
              url,
              finish: () => resolve({ submitted: true, settled: true }),
              fail: (message) => reject(new Error(message)),
            })
          );
        },
      };
    },
  };

  runner.getOrLaunchContext = async () => fakeCtx;

  return {
    store,
    runner,
    calls,
    async cleanup() {
      await runner.stopQueue();
      calls.forEach((c) => c.finish());
      await until(() => runner.activeAttempts.size === 0 && runner.finalizingTasks.size === 0);
      await runner.shutdown();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

test('runs up to 10 groups concurrently per cluster and rests before launching the next cluster', async () => {
  const f = createBatchFixture(12);
  try {
    await f.runner.startQueue('task-1', { minutes: 2, groupsPerBatch: 10, antiSpamEnabled: false, loopEnabled: false });
    await until(() => f.calls.length === 10);

    // Cluster 1 opens 10 groups simultaneously, and does NOT open groups 11-12 yet.
    expect(f.runner.activeAttempts.size).toBe(10);
    expect(f.calls.length).toBe(10);
    expect(f.store.getRunnerSettings().queue.groupsPerBatch).toBe(10);

    // Finishing 9 of 10 tabs keeps waiting for the last tab in the cluster without resting yet.
    for (let i = 0; i < 9; i++) f.calls[i].finish();
    await until(() => f.runner.activeAttempts.size === 1);
    expect(f.calls.length).toBe(10);
    expect(f.store.getRunnerSettings().queue.nextDueAt).toBeNull();

    // Finishing the 10th tab ends cluster 1 and schedules the shared cooldown before cluster 2.
    f.calls[9].finish();
    await until(() => f.runner.activeAttempts.size === 0 && f.runner.finalizingTasks.size === 0);
    const qAfterCluster1 = f.store.getRunnerSettings().queue;
    expect(qAfterCluster1.active).toBe(true);
    expect((qAfterCluster1.nextDueAt ?? 0) > Date.now() + 60000).toBe(true);
    expect(f.calls.length).toBe(10);

    // Simulate cooldown expiry and trigger next cluster (remaining 2 groups).
    f.store.saveRunnerSettings({ queue: { ...qAfterCluster1, nextDueAt: Date.now() - 1 } });
    await f.runner.resumeQueueIfDue();
    await until(() => f.calls.length === 12);
    expect(f.runner.activeAttempts.size).toBe(2);

    f.calls[10].finish();
    f.calls[11].finish();
    await until(() => !f.store.getRunnerSettings().queue.active);
    const savedItems = f.store.loadWorkspace()!.tasks[0].items;
    expect(savedItems.every((item: any) => item.status === 'NEEDS_REVIEW')).toBe(true);
  } finally {
    await f.cleanup();
  }
});

test('clamps groupsPerBatch between 1 and 10 and keeps all groups atomic on restriction warning', async () => {
  const f = createBatchFixture(12);
  try {
    await f.runner.setGroupsPerBatch(99);
    expect(f.store.getRunnerSettings().groupsPerBatch).toBe(10);
    await f.runner.setGroupsPerBatch(0);
    expect(f.store.getRunnerSettings().groupsPerBatch).toBe(1);

    await f.runner.startQueue('task-1', { minutes: 1, groupsPerBatch: 10, antiSpamEnabled: false });
    await until(() => f.calls.length === 10);

    f.calls[0].fail('AUTH_REQUIRED:Cần xác minh lại tài khoản');
    await until(() => Boolean(f.store.getRunnerSettings().safetyLock?.locked));
    expect(f.store.getRunnerSettings().queue.active).toBe(false);
    expect([...f.runner.activeAttempts.values()].every((attempt: any) => attempt.cancelled)).toBe(true);
  } finally {
    await f.cleanup();
  }
});
