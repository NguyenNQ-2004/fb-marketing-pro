import { getSession, saveSession } from '../storage/session';
import { createBrowserPublisher } from './browserPublisher';
import { readFacebookGroups } from './groupReader';
import { autoConnect } from './autoConnect';
import { syncOpenedFacebookProfile } from './autoProfileSync';
import { getSyncStatusForUser, syncOpenedFacebookGroups } from './autoGroupSync';
import { readBrowserIdentity } from './browserIdentity';
import { putCachedMediaBytes } from './mediaCache';
import { getRemoteExtensionConfig } from './remoteConfig';

const WEB_ORIGIN = 'https://fb-marketing-pro.vercel.app';
const QUEUE_KEY = 'autoQueueState';
const SAFETY_LOCK_KEY = 'safetyLockByUser';

export type SafetyLockState = {
  locked: boolean;
  reason: 'RESTRICTION' | 'AUTH_REQUIRED' | 'CONSECUTIVE_FAILURES';
  message: string;
  lockedAt: string;
  facebookUid: string | null;
};

type AutoQueueState = {
  active: boolean;
  userId: string | null;
  taskId: string | null;
  sourceTaskId: string | null;
  nextDueAt: number | null;
  loopEnabled: boolean;
  loopDelayMinutes: number;
  loopRound: number;
  waitingNextRound: boolean;
  lastLoopError: string | null;
  consecutiveFailures: number;
  networkRetries?: number;
};

const EMPTY_QUEUE: AutoQueueState = {
  active: false,
  userId: null,
  taskId: null,
  sourceTaskId: null,
  nextDueAt: null,
  loopEnabled: false,
  loopDelayMinutes: 10,
  loopRound: 1,
  waitingNextRound: false,
  lastLoopError: null,
  consecutiveFailures: 0,
  networkRetries: 0,
};

let queue: Promise<unknown> = Promise.resolve();
const serial = <T>(fn: () => Promise<T>) => {
  const next = queue.then(fn, fn);
  queue = next.catch(() => {});
  return next;
};

class TransientApiError extends Error {}

function isTransientError(err: unknown): boolean {
  if (err instanceof TransientApiError) return true;
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /signal timed out|timed out|quá thời gian|mất kết nối|failed to fetch|networkerror|network error|load failed|HTTP 5\d\d|HTTP 429/i.test(
    msg
  );
}

let recoveringSession = false;
async function api(path: string, method = 'GET', body?: unknown, allowReconnect = true): Promise<any> {
  const session = await getSession();
  if (!session) throw Error('Chưa ghép nối thiết bị.');
  if (new Date(session.expiresAt) <= new Date()) {
    await saveSession(null);
    throw Error('Phiên thiết bị hết hạn. Hãy ghép nối lại.');
  }

  const canRetryInPlace = method === 'GET' || path.endsWith('/clone-round');
  const maxAttempts = canRetryInPlace ? 2 : 1;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let response: Response;
    try {
      response = await fetch(session.base + '/extension' + path, {
        method,
        headers: {
          Authorization: `Device ${session.token}`,
          ...(method !== 'GET'
            ? { 'Content-Type': 'application/json', 'X-CSRF-Protection': '1' }
            : {}),
        },
        ...(method !== 'GET' ? { body: JSON.stringify(body ?? {}) } : {}),
        signal: AbortSignal.timeout(35000),
      });
    } catch (fetchErr) {
      const rawMsg = fetchErr instanceof Error ? fetchErr.message : '';
      const isTimeout =
        (fetchErr instanceof Error && fetchErr.name === 'TimeoutError') ||
        /signal timed out|aborted/i.test(rawMsg);
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 1500));
        continue;
      }
      throw new TransientApiError(
        isTimeout
          ? 'Kết nối máy chủ bị chậm (quá thời gian phản hồi 35 giây).'
          : 'Mất kết nối mạng tạm thời tới máy chủ.'
      );
    }

    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 401) {
        await saveSession(null);
        if (allowReconnect && !recoveringSession) {
          recoveringSession = true;
          try {
            const recovered = await autoConnect(heartbeat, () => publisher.cancel(), false, {
              silent: true,
            }).catch(() => ({ paired: false }));
            if (recovered?.paired) {
              return await api(path, method, body, false);
            }
          } finally {
            recoveringSession = false;
          }
        }
      }
      if (response.status >= 500 || response.status === 429) {
        if (attempt < maxAttempts) {
          await new Promise((r) => setTimeout(r, 1500));
          continue;
        }
        throw new TransientApiError(
          result?.error?.message ?? `Máy chủ đang bận tạm thời (HTTP ${response.status}).`
        );
      }
      throw Error(result?.error?.message ?? `Không thể kết nối API (HTTP ${response.status}).`);
    }
    return result.data;
  }
}

async function getQueueState(): Promise<AutoQueueState> {
  const saved = await chrome.storage.local.get(QUEUE_KEY);
  const raw = saved[QUEUE_KEY] as Partial<AutoQueueState> | undefined;
  if (!raw || typeof raw.active !== 'boolean') return { ...EMPTY_QUEUE };
  const delayVal = Number(raw.loopDelayMinutes);
  const roundVal = Number(raw.loopRound);
  const failuresVal = Number(raw.consecutiveFailures);
  return {
    active: raw.active,
    userId: typeof raw.userId === 'string' ? raw.userId : null,
    taskId: typeof raw.taskId === 'string' ? raw.taskId : null,
    sourceTaskId: typeof raw.sourceTaskId === 'string' ? raw.sourceTaskId : null,
    nextDueAt: typeof raw.nextDueAt === 'number' ? raw.nextDueAt : null,
    loopEnabled: raw.loopEnabled === true,
    loopDelayMinutes: Number.isInteger(delayVal) && delayVal >= 1 && delayVal <= 1440 ? delayVal : 10,
    loopRound: Number.isInteger(roundVal) && roundVal >= 1 ? roundVal : 1,
    waitingNextRound: raw.waitingNextRound === true,
    lastLoopError: typeof raw.lastLoopError === 'string' ? raw.lastLoopError : null,
    consecutiveFailures: Number.isInteger(failuresVal) && failuresVal >= 0 ? failuresVal : 0,
    networkRetries: Number.isInteger(Number(raw.networkRetries)) && Number(raw.networkRetries) >= 0 ? Number(raw.networkRetries) : 0,
  };
}

async function scheduleTransientQueueRetry(qState: AutoQueueState, err: unknown): Promise<boolean> {
  if (!qState.active || !isTransientError(err)) return false;
  const attempt = (qState.networkRetries ?? 0) + 1;
  if (attempt > 5) return false;
  const backoffSec = [35, 60, 90, 120, 180][attempt - 1] ?? 120;
  const retryAt = Date.now() + backoffSec * 1000;
  await setQueueState({
    ...qState,
    nextDueAt: retryAt,
    networkRetries: attempt,
    lastLoopError: null,
  });
  await chrome.alarms.create('auto-next-post', { when: retryAt });
  await notifyWebSyncUpdated('tasks');
  return true;
}

async function setQueueState(state: AutoQueueState): Promise<void> {
  await chrome.storage.local.set({ [QUEUE_KEY]: state });
}

async function clearQueueState(lastLoopError: string | null = null): Promise<void> {
  await chrome.storage.local.set({
    [QUEUE_KEY]: { ...EMPTY_QUEUE, lastLoopError },
  });
  await chrome.alarms.clear('auto-next-post').catch(() => {});
}

async function getSafetyLock(userId?: string | null): Promise<SafetyLockState | null> {
  if (!userId) return null;
  const saved = await chrome.storage.local.get(SAFETY_LOCK_KEY);
  const map = saved[SAFETY_LOCK_KEY] as Record<string, SafetyLockState> | undefined;
  const entry = map?.[userId];
  return entry?.locked ? entry : null;
}

async function setSafetyLock(userId: string, lock: SafetyLockState | null): Promise<void> {
  const saved = await chrome.storage.local.get(SAFETY_LOCK_KEY);
  const map = { ...((saved[SAFETY_LOCK_KEY] as Record<string, SafetyLockState> | undefined) ?? {}) };
  if (lock?.locked) {
    map[userId] = lock;
  } else {
    delete map[userId];
  }
  await chrome.storage.local.set({ [SAFETY_LOCK_KEY]: map });
}

async function clearSafetyLock(userId: string): Promise<void> {
  await setSafetyLock(userId, null);
  const qPrev = await getQueueState();
  if (qPrev.lastLoopError || qPrev.consecutiveFailures > 0) {
    await setQueueState({ ...qPrev, lastLoopError: null, consecutiveFailures: 0 });
  }
}

async function getPostDelayMinutes(): Promise<number> {
  const { postDelayMinutes } = await chrome.storage.local.get('postDelayMinutes');
  const val = Number(postDelayMinutes);
  return Number.isInteger(val) && val >= 1 && val <= 1440 ? val : 2;
}

async function getAntiSpamEnabled(): Promise<boolean> {
  const { antiSpamEnabled } = await chrome.storage.local.get('antiSpamEnabled');
  return antiSpamEnabled !== false;
}

function computeDelayMs(minutes: number, antiSpam: boolean, minFactor = 0.85, spanFactor = 0.45): number {
  const baseMs = Math.max(1, minutes) * 60000;
  if (!antiSpam) return baseMs;
  return Math.max(60000, Math.round(baseMs * (minFactor + Math.random() * spanFactor)));
}

async function resolveCurrentBrowserAccountId(userId: string): Promise<string | null> {
  const identity = await readBrowserIdentity({ openProfileIfMissing: false }).catch(() => null);
  if (!identity?.facebookUid) return null;
  const saved = await chrome.storage.local.get('autoProfileSnapshot');
  const snap = saved.autoProfileSnapshot as
    | { id?: string; userId?: string; facebookUid?: string | null }
    | undefined;
  if (snap?.userId === userId && snap?.id && snap.facebookUid === identity.facebookUid) {
    return snap.id;
  }
  const synced = await syncOpenedFacebookProfile((path, method, body) => api(path, method, body), {
    force: false,
  }).catch(() => null);
  if (synced?.id && synced.facebookUid === identity.facebookUid) return synced.id;
  return null;
}

async function nextQueuedItemId(
  preferredTaskId?: string | null,
  userId?: string | null
): Promise<{ itemId: string; taskId: string } | null> {
  const browserAccountId = userId ? await resolveCurrentBrowserAccountId(userId) : null;
  const isTaskRunnable = (task: any) =>
    task &&
    task.executionMode === 'MANUAL_GROUP' &&
    !['PAUSED', 'CANCELLED', 'COMPLETED', 'FAILED', 'SCHEDULED'].includes(task.status) &&
    (!browserAccountId || !task.facebookAccountId || task.facebookAccountId === browserAccountId);

  if (preferredTaskId) {
    const directTask = await api(`/tasks/${preferredTaskId}`).catch(() => null);
    if (isTaskRunnable(directTask)) {
      const directCandidate = (directTask.items ?? []).find((item: any) =>
        ['PENDING', 'WAITING_CONFIRMATION'].includes(item.status)
      );
      if (directCandidate?.id) return { itemId: directCandidate.id, taskId: directTask.id };
    }
  }

  const tasks = (await api('/tasks')) as any[];
  const runnable = tasks.filter(isTaskRunnable);
  const ordered = preferredTaskId
    ? [...runnable.filter((t) => t.id === preferredTaskId), ...runnable.filter((t) => t.id !== preferredTaskId)]
    : runnable;

  for (const task of ordered) {
    const candidate = (task.items ?? []).find((item: any) =>
      ['PENDING', 'WAITING_CONFIRMATION'].includes(item.status)
    );
    if (candidate?.id) return { itemId: candidate.id, taskId: task.id };
  }
  return null;
}

type SyncScope = 'all' | 'tasks' | 'groups' | 'profile';

const notifyWebSyncUpdated = async (scope: SyncScope = 'all') => {
  const tabs = await chrome.tabs.query({ url: WEB_ORIGIN + '/*' });
  await Promise.all(
    tabs.map((tab) =>
      tab.id
        ? chrome.tabs.sendMessage(tab.id, { action: 'sync-updated', scope }).catch(() => {})
        : Promise.resolve()
    )
  );
};

async function syncCurrentFacebookIdentity() {
  const profile = await syncOpenedFacebookProfile((path, method, body) => api(path, method, body));
  if (profile) await notifyWebSyncUpdated('profile');
  return profile;
}

async function syncAlreadyOpenedGroups() {
  if (publisher.isBusy()) return;
  const count = await syncOpenedFacebookGroups((path, method, body) => api(path, method, body));
  if (count > 0) await notifyWebSyncUpdated('groups');
}

async function pauseAllRunnableTasksOnServer(userId: string): Promise<void> {
  try {
    const [tasks, browserAccountId] = await Promise.all([
      api('/tasks') as Promise<any[]>,
      resolveCurrentBrowserAccountId(userId),
    ]);
    const activeTasks = tasks.filter(
      (task) =>
        task.executionMode === 'MANUAL_GROUP' &&
        ['RUNNING', 'QUEUED', 'WAITING_CONFIRMATION'].includes(task.status) &&
        (!browserAccountId || !task.facebookAccountId || task.facebookAccountId === browserAccountId)
    );
    await Promise.allSettled(activeTasks.map((t) => api(`/tasks/${t.id}/pause`, 'POST')));
  } catch {
    // Best-effort pause; server /browser-result also emergency-pauses matching tasks.
  }
}

async function engageSafetyStop(
  userId: string,
  reason: SafetyLockState['reason'],
  message: string
): Promise<void> {
  const identity = await readBrowserIdentity({ openProfileIfMissing: false }).catch(() => null);
  await clearQueueState(message);
  await setSafetyLock(userId, {
    locked: true,
    reason,
    message,
    lockedAt: new Date().toISOString(),
    facebookUid: identity?.facebookUid ?? null,
  });
  await chrome.alarms.clear('auto-next-post').catch(() => {});
  if (publisher.isBusy()) {
    await publisher.cancel().catch(() => {});
  }
  await pauseAllRunnableTasksOnServer(userId);
  await notifyWebSyncUpdated();
}

async function handlePublisherFinished(info: {
  itemId: string;
  outcome: 'SUBMITTED' | 'NOT_SUBMITTED' | 'UNKNOWN';
  reason: string;
  detail?: string;
}) {
  await notifyWebSyncUpdated('tasks');
  if (info.outcome !== 'SUBMITTED' && info.reason === 'CANCELLED') {
    await clearQueueState();
    await notifyWebSyncUpdated('tasks');
    return;
  }

  const session = await getSession();
  if (info.reason === 'RESTRICTION' || info.reason === 'AUTH_REQUIRED') {
    const detailText = info.detail?.trim() ? ` (${info.detail.trim().slice(0, 180)})` : '';
    const stopMsg =
      info.reason === 'RESTRICTION'
        ? `Phát hiện cảnh báo spam/hạn chế từ Facebook${detailText}. Đã DỪNG TOÀN BỘ tiến trình để bảo vệ tài khoản!`
        : `Facebook yêu cầu đăng nhập lại hoặc xác minh tài khoản${detailText}. Đã DỪNG TOÀN BỘ tiến trình để tránh khóa nick!`;
    if (session?.device.userId) {
      await engageSafetyStop(session.device.userId, info.reason, stopMsg);
    } else {
      await clearQueueState(stopMsg);
      await notifyWebSyncUpdated();
    }
    return;
  }

  const qState = await getQueueState();
  if (!qState.active) return;

  if (!session || new Date(session.expiresAt) <= new Date() || (qState.userId && qState.userId !== session.device.userId)) {
    await clearQueueState();
    await notifyWebSyncUpdated();
    return;
  }

  if (await getSafetyLock(session.device.userId)) {
    await clearQueueState();
    await notifyWebSyncUpdated();
    return;
  }

  const nextFailures = info.outcome === 'SUBMITTED' ? 0 : qState.consecutiveFailures + 1;
  const failureThreshold = info.reason === 'COMPOSER_UNAVAILABLE' ? 6 : 3;
  if (nextFailures >= failureThreshold) {
    await engageSafetyStop(
      session.device.userId,
      'CONSECUTIVE_FAILURES',
      `Có ${nextFailures} lượt đăng liên tiếp không gửi được lên Facebook. Đã tự động DỪNG TOÀN BỘ tiến trình để tránh dính spam/khóa tài khoản.`
    );
    return;
  }

  try {
    const antiSpam = await getAntiSpamEnabled();
    const next = await serial(() => nextQueuedItemId(qState.taskId, session.device.userId));
    if (next) {
      const minutes = await getPostDelayMinutes();
      const nextDueAt = Date.now() + computeDelayMs(minutes, antiSpam, 0.85, 0.45);
      await setQueueState({
        ...qState,
        active: true,
        userId: session.device.userId,
        taskId: next.taskId,
        sourceTaskId: next.taskId,
        nextDueAt,
        waitingNextRound: false,
        lastLoopError: null,
        consecutiveFailures: nextFailures,
        networkRetries: 0,
      });
      await chrome.alarms.create('auto-next-post', { when: nextDueAt });
      await notifyWebSyncUpdated('tasks');
      return;
    }

    if (!qState.loopEnabled) {
      await clearQueueState();
      await notifyWebSyncUpdated('tasks');
      return;
    }

    const finishedTaskId = qState.taskId ?? qState.sourceTaskId;
    if (!finishedTaskId) {
      await clearQueueState();
      await notifyWebSyncUpdated('tasks');
      return;
    }
    const finishedTask = await serial(() => api(`/tasks/${finishedTaskId}`)).catch(() => null);
    if (!finishedTask || ['PAUSED', 'CANCELLED'].includes(finishedTask.status)) {
      await clearQueueState();
      await notifyWebSyncUpdated('tasks');
      return;
    }
    const anySubmitted = (finishedTask.items ?? []).some((item: any) =>
      ['NEEDS_REVIEW', 'SUCCESS'].includes(item.status)
    );
    if (!anySubmitted) {
      await clearQueueState('Tất cả mục trong vòng vừa rồi đều lỗi nên đã tự dừng chế độ lặp.');
      await notifyWebSyncUpdated('tasks');
      return;
    }

    const waitMinutes = Math.max(1, Math.min(1440, qState.loopDelayMinutes || 10));
    const nextDueAt = Date.now() + computeDelayMs(waitMinutes, antiSpam, 0.9, 0.25);
    await setQueueState({
      active: true,
      userId: session.device.userId,
      taskId: null,
      sourceTaskId: finishedTask.id,
      nextDueAt,
      loopEnabled: true,
      loopDelayMinutes: waitMinutes,
      loopRound: qState.loopRound + 1,
      waitingNextRound: true,
      lastLoopError: null,
      consecutiveFailures: nextFailures,
      networkRetries: 0,
    });
    await chrome.alarms.create('auto-next-post', { when: nextDueAt });
    await notifyWebSyncUpdated('tasks');
  } catch (err) {
    if (await scheduleTransientQueueRetry(qState, err)) {
      return;
    }
    await clearQueueState(
      err instanceof Error ? err.message : 'Không thể lên lịch lượt đăng kế tiếp.'
    );
    await notifyWebSyncUpdated('tasks');
  }
}

const publisher = createBrowserPublisher(
  (path, method, body) => serial(() => api(path, method, body)),
  (info) => {
    void handlePublisherFinished(info);
  }
);
const recovery = publisher.recover().catch(() => {});

async function resumeAutoQueueIfDue() {
  await recovery;
  const qState = await getQueueState();
  if (!qState.active) return;

  const session = await getSession();
  if (!session || new Date(session.expiresAt) <= new Date()) {
    await clearQueueState();
    return;
  }
  if (qState.userId && qState.userId !== session.device.userId) {
    await clearQueueState();
    return;
  }
  const lock = await getSafetyLock(session.device.userId);
  if (lock?.locked) {
    await clearQueueState(lock.message);
    await notifyWebSyncUpdated();
    return;
  }
  if (qState.nextDueAt && Date.now() < qState.nextDueAt) {
    await chrome.alarms.create('auto-next-post', { when: qState.nextDueAt });
    return;
  }
  if (publisher.isBusy()) return;

  try {
    if (qState.waitingNextRound) {
      if (!qState.loopEnabled || !qState.sourceTaskId) {
        await clearQueueState();
        return;
      }
      const sourceTask = await serial(() => api(`/tasks/${qState.sourceTaskId}`)).catch(() => null);
      if (!sourceTask || ['PAUSED', 'CANCELLED'].includes(sourceTask.status)) {
        await clearQueueState();
        await notifyWebSyncUpdated();
        return;
      }
      const idempotencyKey = `loop-${qState.sourceTaskId}-r${qState.loopRound}`;
      const cloned = await serial(() =>
        api(`/tasks/${qState.sourceTaskId}/clone-round`, 'POST', { idempotencyKey })
      );
      const candidate = (cloned?.items ?? []).find((item: any) =>
        ['PENDING', 'WAITING_CONFIRMATION'].includes(item.status)
      );
      if (!candidate?.id) {
        await clearQueueState();
        await notifyWebSyncUpdated();
        return;
      }
      await setQueueState({
        ...qState,
        active: true,
        userId: session.device.userId,
        taskId: cloned.id,
        sourceTaskId: cloned.id,
        nextDueAt: null,
        waitingNextRound: false,
        lastLoopError: null,
        consecutiveFailures: 0,
        networkRetries: 0,
      });
      await notifyWebSyncUpdated('tasks');
      await publisher.start(candidate.id);
      return;
    }

    const next = await serial(() => nextQueuedItemId(qState.taskId, session.device.userId));
    if (!next) {
      await clearQueueState();
      await notifyWebSyncUpdated('tasks');
      return;
    }
    await setQueueState({
      ...qState,
      active: true,
      userId: session.device.userId,
      taskId: next.taskId,
      sourceTaskId: next.taskId,
      nextDueAt: null,
      waitingNextRound: false,
      lastLoopError: null,
      consecutiveFailures: qState.consecutiveFailures,
      networkRetries: 0,
    });
    await publisher.start(next.itemId);
  } catch (err) {
    if (!(await getSession())) {
      await clearQueueState();
      await notifyWebSyncUpdated('tasks');
      return;
    }
    if (await scheduleTransientQueueRetry(qState, err)) {
      return;
    }
    const rawMsg = err instanceof Error ? err.message : '';
    const friendlyMsg = isTransientError(err)
      ? 'Mất kết nối máy chủ quá lâu sau 5 lần tự thử lại. Hãy kiểm tra mạng rồi bấm "Tiếp tục đăng".'
      : rawMsg || 'Không thể tiếp tục chuỗi đăng lặp.';
    await clearQueueState(friendlyMsg);
    await notifyWebSyncUpdated('tasks');
  }
}

const HEARTBEAT_AT_KEY = 'lastHeartbeatAt';
const HEARTBEAT_MIN_GAP_MS = 180_000;

async function heartbeat() {
  const session = await getSession();
  if (!session) return;
  const data = await api('/heartbeat', 'POST', {
    extensionVersion: chrome.runtime.getManifest().version,
  });
  await saveSession({
    ...session,
    token: data.deviceToken,
    expiresAt: data.expiresAt,
  });
  await chrome.storage.session.set({ [HEARTBEAT_AT_KEY]: Date.now() }).catch(() => {});
}

async function heartbeatIfStale(minGapMs = HEARTBEAT_MIN_GAP_MS) {
  const stored = await chrome.storage.session.get(HEARTBEAT_AT_KEY).catch(() => ({} as any));
  const lastAt = Number(stored?.[HEARTBEAT_AT_KEY] ?? 0);
  if (lastAt && Date.now() - lastAt < minGapMs) return;
  await heartbeat();
}

async function readPopupState() {
  const session = await getSession();
  const [local, delay, antiSpamEnabled, queueState, remoteCfg] = await Promise.all([
    chrome.storage.local.get(['autoProfileSnapshot', 'autoGroupCount']),
    getPostDelayMinutes(),
    getAntiSpamEnabled(),
    getQueueState(),
    getRemoteExtensionConfig().catch(() => null),
  ]);
  const latestExtensionVersion = remoteCfg?.latestExtensionVersion ?? null;
  if (!session) {
    return {
      paired: false,
      tasks: [],
      postDelayMinutes: delay,
      antiSpamEnabled,
      queue: queueState,
      safetyLock: null,
      latestExtensionVersion,
    };
  }
  const [tasks, syncStatus, safetyLock] = await Promise.all([
    api('/tasks'),
    getSyncStatusForUser(session.device.userId),
    getSafetyLock(session.device.userId),
  ]);
  const snap = local.autoProfileSnapshot as
    | { userId?: string; displayName: string; facebookUid: string | null; profileUrl: string; syncedAt?: string }
    | undefined;
  return {
    paired: true,
    device: session.device,
    base: session.base,
    tasks,
    browserAttempt: await publisher.state(),
    browserProfile: snap?.userId === session.device.userId ? snap : null,
    autoGroupCount: local.autoGroupCount ?? null,
    syncStatus,
    postDelayMinutes: delay,
    antiSpamEnabled,
    queue: queueState,
    safetyLock,
    latestExtensionVersion,
  };
}

async function syncFacebookContext(options: { forceProfile?: boolean; forceGroups?: boolean } = {}) {
  const profile = await syncOpenedFacebookProfile(
    (path, method, body) => api(path, method, body),
    { force: options.forceProfile }
  );
  const groupCount = await syncOpenedFacebookGroups(
    (path, method, body) => api(path, method, body),
    { force: options.forceGroups, profile }
  );
  if (profile || groupCount > 0) {
    await notifyWebSyncUpdated();
  }
  return { profile, groupCount };
}

async function openFacebookGroupsTab() {
  const existing = (await chrome.tabs.query({ url: 'https://www.facebook.com/groups/joins*' }))[0];
  if (existing?.id) {
    await chrome.tabs.update(existing.id, { active: true });
    return { opened: true, tabId: existing.id };
  }
  const created = await chrome.tabs.create({ url: 'https://www.facebook.com/groups/joins/', active: true });
  return { opened: true, tabId: created.id ?? null };
}

async function ensureConnectedForWebUser(userId: unknown, preferredTabId?: number) {
  let session = await getSession();
  if (
    !session ||
    new Date(session.expiresAt) <= new Date() ||
    session.base !== WEB_ORIGIN + '/api' ||
    (typeof userId === 'string' && session.device.userId !== userId)
  ) {
    await serial(() =>
      autoConnect(heartbeat, () => publisher.cancel(), false, {
        silent: true,
        preferredTabId,
      })
    ).catch(() => {});
    session = await getSession();
  }
  if (
    !session ||
    new Date(session.expiresAt) <= new Date() ||
    session.base !== WEB_ORIGIN + '/api' ||
    (typeof userId === 'string' && session.device.userId !== userId)
  ) {
    throw Error('Hãy ghép nối extension với đúng tài khoản web này trước.');
  }
  return session;
}

const stagedMediaChunks = new Map<string, { chunks: Map<number, Uint8Array>; createdAt: number }>();

const EXTERNAL_ACTIONS = new Set([
  'resolve-group',
  'scan-groups',
  'read-profile',
  'sync-profile-now',
  'get-sync-status',
  'set-post-delay',
  'set-anti-spam',
  'set-loop-config',
  'start-queue',
  'stop-queue',
  'clear-safety-lock',
  'open-fb-groups',
  'cache-media-chunk',
  'cache-media-end',
]);

chrome.runtime.onMessageExternal.addListener((message, sender, respond) => {
  if (
    !sender.url ||
    new URL(sender.url).origin !== WEB_ORIGIN ||
    !EXTERNAL_ACTIONS.has(message?.action)
  ) {
    return false;
  }

  void (async () => {
    if (message.action === 'open-fb-groups') {
      return await openFacebookGroupsTab();
    }

    if (message.action === 'cache-media-chunk') {
      const mediaId = typeof message.mediaId === 'string' ? message.mediaId : '';
      const index = Number(message.index);
      const data = typeof message.data === 'string' ? message.data : '';
      if (!mediaId || !Number.isInteger(index) || index < 0 || !data) {
        throw Error('Dữ liệu chunk cache không hợp lệ.');
      }
      const now = Date.now();
      for (const [k, v] of stagedMediaChunks) {
        if (now - v.createdAt > 120000) stagedMediaChunks.delete(k);
      }
      let entry = stagedMediaChunks.get(mediaId);
      if (!entry || index === 0) {
        entry = { chunks: new Map(), createdAt: now };
        stagedMediaChunks.set(mediaId, entry);
      }
      const bin = atob(data);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      entry.chunks.set(index, arr);
      return { buffered: index };
    }

    if (message.action === 'cache-media-end') {
      const mediaId = typeof message.mediaId === 'string' ? message.mediaId : '';
      const mime = typeof message.mime === 'string' ? message.mime : 'application/octet-stream';
      const size = Number(message.size);
      const entry = stagedMediaChunks.get(mediaId);
      stagedMediaChunks.delete(mediaId);
      if (!entry || !mediaId || !Number.isFinite(size) || size <= 0 || size > 25 * 1024 * 1024) {
        return { cached: false };
      }
      const ordered = [...entry.chunks.entries()].sort((a, b) => a[0] - b[0]);
      const combined = new Uint8Array(ordered.reduce((sum, [, c]) => sum + c.length, 0));
      let offset = 0;
      for (const [, c] of ordered) {
        combined.set(c, offset);
        offset += c.length;
      }
      if (combined.byteLength !== size) return { cached: false };
      await putCachedMediaBytes(mediaId, size, mime, combined);
      return { cached: true };
    }

    const session = await ensureConnectedForWebUser(message.userId, sender.tab?.id);
    // Keep device fresh at most once every 3 minutes without flooding API/DB on 5s-15s UI checks.
    void serial(() => heartbeatIfStale()).catch(() => {});

    if (message.action === 'get-sync-status') {
      const [status, minutes, antiSpamEnabled, queueState, safetyLock] = await Promise.all([
        getSyncStatusForUser(session.device.userId),
        getPostDelayMinutes(),
        getAntiSpamEnabled(),
        getQueueState(),
        getSafetyLock(session.device.userId),
      ]);
      return {
        ...status,
        postDelayMinutes: minutes,
        antiSpamEnabled,
        extensionVersion: chrome.runtime.getManifest().version,
        queue: queueState.userId && queueState.userId !== session.device.userId ? null : queueState,
        safetyLock,
      };
    }

    if (message.action === 'clear-safety-lock') {
      await clearSafetyLock(session.device.userId);
      await notifyWebSyncUpdated();
      return { cleared: true, safetyLock: null };
    }

    if (message.action === 'set-post-delay') {
      const minutes = Number(message.minutes);
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) {
        throw Error('Thời gian chờ phải từ 1 đến 1.440 phút.');
      }
      await chrome.storage.local.set({ postDelayMinutes: minutes });
      return { minutes };
    }

    if (message.action === 'set-anti-spam') {
      const enabled = message.enabled !== false;
      await chrome.storage.local.set({ antiSpamEnabled: enabled });
      return { antiSpamEnabled: enabled };
    }

    if (message.action === 'set-loop-config') {
      const qPrev = await getQueueState();
      const loopEnabled = Boolean(message.loopEnabled);
      if (loopEnabled) {
        const lock = await getSafetyLock(session.device.userId);
        if (lock?.locked) {
          throw Error(`Đang bật khóa an toàn chống spam: ${lock.message}`);
        }
      }
      const rawDelay = message.loopDelayMinutes !== undefined ? Number(message.loopDelayMinutes) : qPrev.loopDelayMinutes;
      const loopDelayMinutes =
        Number.isInteger(rawDelay) && rawDelay >= 1 && rawDelay <= 1440 ? rawDelay : qPrev.loopDelayMinutes;
      if (!loopEnabled && qPrev.waitingNextRound) {
        await clearQueueState();
        await notifyWebSyncUpdated('tasks');
        return { queue: await getQueueState() };
      }
      const nextTaskId = typeof message.taskId === 'string' ? message.taskId : qPrev.taskId;
      const nextSourceId = typeof message.taskId === 'string' ? message.taskId : (qPrev.sourceTaskId ?? nextTaskId);
      await setQueueState({
        ...qPrev,
        loopEnabled,
        loopDelayMinutes,
        ...(nextTaskId ? { taskId: nextTaskId } : {}),
        ...(nextSourceId ? { sourceTaskId: nextSourceId } : {}),
        ...(loopEnabled ? { lastLoopError: null } : {}),
      });
      await notifyWebSyncUpdated('tasks');
      return { queue: await getQueueState() };
    }

    if (message.action === 'stop-queue') {
      await clearQueueState();
      await publisher.cancel();
      await notifyWebSyncUpdated('tasks');
      return { stopped: true };
    }

    if (message.action === 'start-queue') {
      await recovery;
      const lock = await getSafetyLock(session.device.userId);
      if (lock?.locked) {
        throw Error(
          `Đang bật khóa an toàn chống spam: ${lock.message} Hãy kiểm tra tài khoản Facebook và bấm "Mở khóa an toàn" trước khi đăng tiếp.`
        );
      }
      if (publisher.isBusy()) throw Error('Một lượt đăng đang chạy trên Facebook.');
      if (
        !await chrome.permissions.contains({
          permissions: ['scripting'],
          origins: ['https://www.facebook.com/*'],
        })
      ) {
        throw Error('Hãy mở biểu tượng extension và bấm "Cho phép đọc Facebook" một lần rồi thử lại.');
      }
      if (message.minutes !== undefined) {
        const minutes = Number(message.minutes);
        if (Number.isInteger(minutes) && minutes >= 1 && minutes <= 1440) {
          await chrome.storage.local.set({ postDelayMinutes: minutes });
        }
      }
      if (message.antiSpamEnabled !== undefined) {
        await chrome.storage.local.set({ antiSpamEnabled: message.antiSpamEnabled !== false });
      }
      const requestedTaskId = typeof message.taskId === 'string' ? message.taskId : null;
      if (requestedTaskId) {
        const [requestedTask, browserAccountId] = await Promise.all([
          serial(() => api(`/tasks/${requestedTaskId}`)).catch(() => null),
          resolveCurrentBrowserAccountId(session.device.userId),
        ]);
        if (
          requestedTask?.facebookAccountId &&
          browserAccountId &&
          requestedTask.facebookAccountId !== browserAccountId
        ) {
          throw Error('Tác vụ này thuộc hồ sơ Facebook khác với nick đang đăng nhập trong Chrome này.');
        }
      }
      const next = await serial(() => nextQueuedItemId(requestedTaskId, session.device.userId));
      if (!next) throw Error('Không có mục nào đang chờ thực thi cho tác vụ này.');
      const qPrev = await getQueueState();
      const loopEnabled =
        message.loopEnabled !== undefined ? Boolean(message.loopEnabled) : qPrev.loopEnabled;
      const rawLoopDelay =
        message.loopDelayMinutes !== undefined
          ? Number(message.loopDelayMinutes)
          : qPrev.loopDelayMinutes;
      const loopDelayMinutes =
        Number.isInteger(rawLoopDelay) && rawLoopDelay >= 1 && rawLoopDelay <= 1440
          ? rawLoopDelay
          : qPrev.loopDelayMinutes;
      await setQueueState({
        active: true,
        userId: session.device.userId,
        taskId: next.taskId,
        sourceTaskId: next.taskId,
        nextDueAt: null,
        loopEnabled,
        loopDelayMinutes,
        loopRound: qPrev.taskId === next.taskId && qPrev.loopRound >= 1 ? qPrev.loopRound : 1,
        waitingNextRound: false,
        lastLoopError: null,
        consecutiveFailures: 0,
      });
      await publisher.start(next.itemId);
      return { started: true, itemId: next.itemId, queue: await getQueueState() };
    }

    const attempt = await publisher.state();
    if (attempt && ['OPENING', 'PREPARING', 'SUBMITTING'].includes(attempt.phase)) {
      throw Error('Đang đăng bài. Hãy đợi lượt đăng kết thúc rồi đọc Facebook.');
    }

    if (message.action === 'read-profile') {
      return await readBrowserIdentity({ openProfileIfMissing: true });
    }

    if (message.action === 'sync-profile-now') {
      const profile = await syncOpenedFacebookProfile((path, method, body) => api(path, method, body), { force: true });
      if (profile) await notifyWebSyncUpdated();
      return profile;
    }

    if (message.action === 'resolve-group') {
      return await readFacebookGroups('resolve-group', message.url, { closeAfterRead: true });
    }

    // scan-groups
    let profile: { displayName: string; facebookUid: string | null; profileUrl: string; avatarUrl?: string | null } | null = null;
    if (message.includeProfile) {
      try {
        const synced = await syncOpenedFacebookProfile((path, method, body) => api(path, method, body), { force: true });
        if (synced) {
          profile = synced;
          await notifyWebSyncUpdated();
        } else {
          profile = await readBrowserIdentity({ openProfileIfMissing: true });
        }
      } catch {
        const saved = await chrome.storage.local.get('autoProfileSnapshot');
        const snap = saved.autoProfileSnapshot as
          | { userId?: string; displayName: string; facebookUid: string | null; profileUrl: string; avatarUrl?: string | null }
          | undefined;
        if (snap && snap.userId === session.device.userId) {
          profile = snap;
        }
      }
    }
    const groupsData = await readFacebookGroups('scan-groups', undefined, { closeAfterRead: true });
    return { ...groupsData, profile };
  })()
    .then((data) => respond({ ok: true, data }))
    .catch((error) => respond({ ok: false, error: error instanceof Error ? error.message : 'Thao tác thất bại.' }));
  return true;
});

chrome.runtime.onInstalled.addListener(() => {
  void chrome.alarms.create('heartbeat', { periodInMinutes: 3 });
  void resumeAutoQueueIfDue();
});

chrome.runtime.onStartup.addListener(() => {
  void chrome.alarms.create('heartbeat', { periodInMinutes: 3 });
  void serial(async () => {
    await autoConnect(heartbeat, () => publisher.cancel(), false, { silent: true });
    await syncCurrentFacebookIdentity();
    await syncAlreadyOpenedGroups();
  }).catch(() => {});
  void resumeAutoQueueIfDue();
});

chrome.cookies.onChanged.addListener((change) => {
  if (change.removed || !['c_user', 'xs'].includes(change.cookie.name) ||
      !/(^|\.)facebook\.com$/.test(change.cookie.domain)) return;
  void serial(syncCurrentFacebookIdentity).catch(() => {});
});

chrome.tabs.onUpdated.addListener((_tabId, change, tab) => {
  if (change.status !== 'complete' ||
      !/^https:\/\/www\.facebook\.com\/groups\/joins(?:[/?#]|$)/.test(tab.url ?? '')) return;
  void serial(async () => {
    await syncCurrentFacebookIdentity();
    await syncAlreadyOpenedGroups();
  }).catch(() => {});
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'heartbeat') {
    void serial(heartbeat).catch(() => {});
  }
  if (alarm.name === 'auto-next-post') {
    void resumeAutoQueueIfDue();
  }
});

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id) return false;

  // Content script events from FB POST PRO web tab
  if (sender.tab) {
    if (!sender.url || new URL(sender.url).origin !== WEB_ORIGIN) return false;
    if (message?.action === 'web-session-ready') {
      void serial(async () => {
        const current = await getSession();
        if (
          !current ||
          new Date(current.expiresAt) <= new Date() ||
          current.base !== WEB_ORIGIN + '/api' ||
          (typeof message.userId === 'string' && current.device.userId !== message.userId)
        ) {
          await autoConnect(heartbeat, () => publisher.cancel(), false, {
            silent: true,
            preferredTabId: sender.tab?.id,
          });
        }
        await syncCurrentFacebookIdentity();
        await syncAlreadyOpenedGroups();
      }).catch(() => {});
      respond({ ok: true });
      return false;
    }
    if (message?.action === 'web-session-logout') {
      void serial(async () => {
        await publisher.cancel();
        await clearQueueState();
        try {
          if (await getSession()) await api('/disconnect', 'POST');
        } catch {
        } finally {
          await saveSession(null);
          await chrome.storage.local.remove('autoConnectDisabled');
        }
      }).catch(() => {});
      respond({ ok: true });
      return false;
    }
    return false;
  }

  // Extension UI (popup) actions
  if (message.action === 'set-loop-config') {
    void (async () => {
      const qPrev = await getQueueState();
      const loopEnabled = Boolean(message.loopEnabled);
      const rawDelay =
        message.loopDelayMinutes !== undefined
          ? Number(message.loopDelayMinutes)
          : qPrev.loopDelayMinutes;
      const loopDelayMinutes =
        Number.isInteger(rawDelay) && rawDelay >= 1 && rawDelay <= 1440
          ? rawDelay
          : qPrev.loopDelayMinutes;
      if (!loopEnabled && qPrev.waitingNextRound) {
        await clearQueueState();
        await notifyWebSyncUpdated();
        return await getQueueState();
      }
      const next = {
        ...qPrev,
        loopEnabled,
        loopDelayMinutes,
        ...(loopEnabled ? { lastLoopError: null } : {}),
      };
      await setQueueState(next);
      await notifyWebSyncUpdated();
      return next;
    })()
      .then((data) => respond({ ok: true, data }))
      .catch((error) => respond({ ok: false, error: error instanceof Error ? error.message : 'Thao tác thất bại.' }));
    return true;
  }

  if (message.action === 'browser-start' || message.action === 'browser-stop') {
    void (async () => {
      await recovery;
      if (message.action === 'browser-stop') {
        await clearQueueState();
        await notifyWebSyncUpdated();
        return publisher.cancel();
      }
      const session = await getSession();
      if (session) {
        const lock = await getSafetyLock(session.device.userId);
        if (lock?.locked) {
          throw Error(
            `Đang bật khóa an toàn chống spam: ${lock.message} Hãy kiểm tra tài khoản Facebook và bấm "Mở khóa chạy lại" trước.`
          );
        }
        const qPrev = await getQueueState();
        const taskId = typeof message.taskId === 'string' ? message.taskId : null;
        await setQueueState({
          ...qPrev,
          active: true,
          userId: session.device.userId,
          taskId,
          sourceTaskId: taskId ?? qPrev.sourceTaskId,
          nextDueAt: null,
          loopRound: qPrev.taskId === taskId ? qPrev.loopRound : 1,
          waitingNextRound: false,
          lastLoopError: null,
          consecutiveFailures: 0,
        });
      }
      return publisher.start(String(message.itemId));
    })()
      .then((data) => respond({ ok: true, data }))
      .catch((error) => respond({ ok: false, error: error instanceof Error ? error.message : 'Thao tác thất bại.' }));
    return true;
  }

  // Reading the popup must not wait behind profile/group scans or a slow pairing attempt.
  if (message.action === 'state') {
    void readPopupState()
      .then((data) => respond({ ok: true, data }))
      .catch((error) => respond({ ok: false, error: error instanceof Error ? error.message : 'Không tải được trạng thái.' }));
    return true;
  }

  void serial(async () => {
    if (message.action === 'auto-connect') {
      const result = await autoConnect(heartbeat, () => publisher.cancel(), message.force === true);
      if (result.paired) void serial(syncCurrentFacebookIdentity).catch(() => {});
      return result;
    }

    if (message.action === 'scan-groups-now') {
      return await syncFacebookContext({ forceProfile: true, forceGroups: true });
    }

    if (message.action === 'sync-profile-now') {
      const profile = await syncOpenedFacebookProfile((path, method, body) => api(path, method, body), { force: true });
      if (profile) await notifyWebSyncUpdated();
      return profile;
    }

    if (message.action === 'open-fb-groups') {
      return await openFacebookGroupsTab();
    }

    if (message.action === 'pair') {
      const base = String(message.base).replace(/\/$/, '');
      const parsed = new URL(base);
      if (
        !(
          parsed.protocol === 'https:' ||
          (parsed.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(parsed.hostname))
        ) ||
        parsed.pathname !== '/api' ||
        parsed.search ||
        parsed.hash ||
        parsed.username ||
        parsed.password
      ) {
        throw Error('Dùng URL HTTPS của API, kết thúc bằng /api.');
      }
      const { lastPairedDevice } = (await chrome.storage.local.get('lastPairedDevice')) as {
        lastPairedDevice?: { id?: string; userId?: string };
      };
      const r = await fetch(base + '/extension/pair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Protection': '1' },
        body: JSON.stringify({
          code: message.code,
          deviceName: 'Chrome Companion',
          extensionVersion: chrome.runtime.getManifest().version,
          ...(typeof lastPairedDevice?.id === 'string' ? { previousDeviceId: lastPairedDevice.id } : {}),
        }),
      });
      const result = await r.json();
      if (!r.ok) throw Error(result.error?.message ?? 'Ghép nối thất bại.');
      await saveSession({
        base,
        token: result.data.deviceToken,
        expiresAt: result.data.expiresAt,
        device: result.data.device,
      });
      await chrome.storage.local.set({
        lastPairedDevice: { id: result.data.device.id, userId: result.data.device.userId },
      });
      await chrome.alarms.create('heartbeat', { periodInMinutes: 3 });
      await chrome.storage.session.set({ [HEARTBEAT_AT_KEY]: Date.now() }).catch(() => {});
      return { paired: true };
    }

    if (message.action === 'set-post-delay') {
      const minutes = Number(message.minutes);
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) {
        throw Error('Thời gian chờ phải từ 1 đến 1.440 phút.');
      }
      await chrome.storage.local.set({ postDelayMinutes: minutes });
      return { minutes };
    }

    if (message.action === 'confirm') {
      if (!['SUCCESS', 'FAILED', 'NEEDS_REVIEW'].includes(message.status)) {
        throw Error('Kết quả không hợp lệ.');
      }
      const res = await api(`/items/${message.itemId}/confirm`, 'POST', {
        status: message.status,
        resultPostUrl: message.resultPostUrl || null,
        errorMessage: message.errorMessage || null,
      });
      await notifyWebSyncUpdated('tasks');
      return res;
    }

    if (message.action === 'clear-safety-lock') {
      const session = await getSession();
      if (session) {
        await clearSafetyLock(session.device.userId);
        await notifyWebSyncUpdated('tasks');
      }
      return { cleared: true };
    }

    if (['pause', 'resume', 'cancel'].includes(message.action)) {
      if (message.action === 'resume') {
        const session = await getSession();
        const lock = await getSafetyLock(session?.device.userId);
        if (lock?.locked) {
          throw Error(`Đang bật khóa an toàn chống spam: ${lock.message} Hãy mở khóa trước khi tiếp tục.`);
        }
      } else {
        await clearQueueState();
        await publisher.cancel();
      }
      const res = await api(`/tasks/${message.taskId}/${message.action}`, 'POST');
      await notifyWebSyncUpdated('tasks');
      return res;
    }

    if (message.action === 'disconnect') {
      await clearQueueState();
      await publisher.cancel();
      try {
        await api('/disconnect', 'POST');
      } finally {
        await saveSession(null);
        await chrome.storage.local.set({ autoConnectDisabled: true });
      }
      return { disconnected: true };
    }

    if (message.action === 'dashboard') {
      const session = await getSession();
      if (session) await chrome.tabs.create({ url: new URL('/dashboard', session.base).href });
      return {};
    }

    throw Error('Thao tác không được hỗ trợ.');
  })
    .then((data) => respond({ ok: true, data }))
    .catch((error) => respond({ ok: false, error: error instanceof Error ? error.message : 'Thao tác thất bại.' }));
  return true;
});
