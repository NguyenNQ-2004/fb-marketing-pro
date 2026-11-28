import { getSession, saveSession } from '../storage/session';
import { createBrowserPublisher } from './browserPublisher';
import { readFacebookGroups } from './groupReader';
import { autoConnect } from './autoConnect';
import { syncOpenedFacebookProfile } from './autoProfileSync';
import { getSyncStatusForUser, syncOpenedFacebookGroups } from './autoGroupSync';
import { readBrowserIdentity } from './browserIdentity';

const WEB_ORIGIN = 'https://fb-marketing-pro.vercel.app';
const QUEUE_KEY = 'autoQueueState';

type AutoQueueState = {
  active: boolean;
  userId: string | null;
  taskId: string | null;
  nextDueAt: number | null;
};

const EMPTY_QUEUE: AutoQueueState = {
  active: false,
  userId: null,
  taskId: null,
  nextDueAt: null,
};

let queue: Promise<unknown> = Promise.resolve();
const serial = <T>(fn: () => Promise<T>) => {
  const next = queue.then(fn, fn);
  queue = next.catch(() => {});
  return next;
};

async function api(path: string, method = 'GET', body?: unknown) {
  const session = await getSession();
  if (!session) throw Error('Chưa ghép nối thiết bị.');
  if (new Date(session.expiresAt) <= new Date()) {
    await saveSession(null);
    throw Error('Phiên thiết bị hết hạn. Hãy ghép nối lại.');
  }
  const response = await fetch(session.base + '/extension' + path, {
    method,
    headers: {
      Authorization: `Device ${session.token}`,
      ...(method !== 'GET'
        ? { 'Content-Type': 'application/json', 'X-CSRF-Protection': '1' }
        : {}),
    },
    ...(method !== 'GET' ? { body: JSON.stringify(body ?? {}) } : {}),
    signal: AbortSignal.timeout(15000),
  });
  const result = await response.json();
  if (!response.ok) {
    if (response.status === 401) await saveSession(null);
    throw Error(result.error?.message ?? 'Không thể kết nối API.');
  }
  return result.data;
}

async function getQueueState(): Promise<AutoQueueState> {
  const saved = await chrome.storage.local.get(QUEUE_KEY);
  const raw = saved[QUEUE_KEY] as Partial<AutoQueueState> | undefined;
  if (!raw || typeof raw.active !== 'boolean') return { ...EMPTY_QUEUE };
  return {
    active: raw.active,
    userId: typeof raw.userId === 'string' ? raw.userId : null,
    taskId: typeof raw.taskId === 'string' ? raw.taskId : null,
    nextDueAt: typeof raw.nextDueAt === 'number' ? raw.nextDueAt : null,
  };
}

async function setQueueState(state: AutoQueueState): Promise<void> {
  await chrome.storage.local.set({ [QUEUE_KEY]: state });
}

async function clearQueueState(): Promise<void> {
  await chrome.storage.local.set({ [QUEUE_KEY]: { ...EMPTY_QUEUE } });
  await chrome.alarms.clear('auto-next-post').catch(() => {});
}

async function getPostDelayMinutes(): Promise<number> {
  const { postDelayMinutes } = await chrome.storage.local.get('postDelayMinutes');
  const val = Number(postDelayMinutes);
  return Number.isInteger(val) && val >= 1 && val <= 1440 ? val : 2;
}

async function nextQueuedItemId(preferredTaskId?: string | null): Promise<{ itemId: string; taskId: string } | null> {
  const tasks = (await api('/tasks')) as any[];
  const runnable = tasks.filter(
    (task) =>
      task.executionMode === 'MANUAL_GROUP' &&
      !['PAUSED', 'CANCELLED', 'COMPLETED', 'FAILED', 'SCHEDULED'].includes(task.status)
  );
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

const notifyWebSyncUpdated = async () => {
  const tabs = await chrome.tabs.query({ url: WEB_ORIGIN + '/*' });
  await Promise.all(
    tabs.map((tab) =>
      tab.id
        ? chrome.tabs.sendMessage(tab.id, { action: 'sync-updated' }).catch(() => {})
        : Promise.resolve()
    )
  );
};

async function syncCurrentFacebookIdentity() {
  const profile = await syncOpenedFacebookProfile((path, method, body) => api(path, method, body));
  if (profile) await notifyWebSyncUpdated();
  return profile;
}

async function syncAlreadyOpenedGroups() {
  if (publisher.isBusy()) return;
  const count = await syncOpenedFacebookGroups((path, method, body) => api(path, method, body));
  if (count > 0) await notifyWebSyncUpdated();
}

async function handlePublisherFinished(info: {
  itemId: string;
  outcome: 'SUBMITTED' | 'NOT_SUBMITTED' | 'UNKNOWN';
  reason: string;
}) {
  await notifyWebSyncUpdated();
  if (info.outcome !== 'SUBMITTED' || ['CANCELLED', 'AUTH_REQUIRED', 'RESTRICTION'].includes(info.reason)) {
    await clearQueueState();
    return;
  }
  const qState = await getQueueState();
  if (!qState.active) return;

  const session = await getSession();
  if (!session || new Date(session.expiresAt) <= new Date() || (qState.userId && qState.userId !== session.device.userId)) {
    await clearQueueState();
    return;
  }

  try {
    const next = await serial(() => nextQueuedItemId(qState.taskId));
    if (!next) {
      await clearQueueState();
      return;
    }
    const minutes = await getPostDelayMinutes();
    const nextDueAt = Date.now() + minutes * 60000;
    await setQueueState({
      active: true,
      userId: session.device.userId,
      taskId: next.taskId,
      nextDueAt,
    });
    await chrome.alarms.create('auto-next-post', { when: nextDueAt });
  } catch {
    await clearQueueState();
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
  if (qState.nextDueAt && Date.now() < qState.nextDueAt) {
    await chrome.alarms.create('auto-next-post', { when: qState.nextDueAt });
    return;
  }
  if (publisher.isBusy()) return;

  try {
    const next = await serial(() => nextQueuedItemId(qState.taskId));
    if (!next) {
      await clearQueueState();
      return;
    }
    await setQueueState({
      active: true,
      userId: session.device.userId,
      taskId: next.taskId,
      nextDueAt: null,
    });
    await publisher.start(next.itemId);
  } catch {
    // Keep state or clear if unauthorized (api() already cleared session on 401)
    if (!(await getSession())) await clearQueueState();
  }
}

async function heartbeat() {
  const session = await getSession();
  if (!session) return;
  const data = await api('/heartbeat', 'POST');
  await saveSession({
    ...session,
    token: data.deviceToken,
    expiresAt: data.expiresAt,
  });
}

async function readPopupState() {
  const session = await getSession();
  const [local, delay, queueState] = await Promise.all([
    chrome.storage.local.get(['autoProfileSnapshot', 'autoGroupCount']),
    getPostDelayMinutes(),
    getQueueState(),
  ]);
  if (!session) return { paired: false, tasks: [], postDelayMinutes: delay, queue: queueState };
  const [tasks, syncStatus] = await Promise.all([
    api('/tasks'),
    getSyncStatusForUser(session.device.userId),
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
    queue: queueState,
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

const EXTERNAL_ACTIONS = new Set([
  'resolve-group',
  'scan-groups',
  'read-profile',
  'sync-profile-now',
  'get-sync-status',
  'set-post-delay',
  'start-queue',
  'stop-queue',
  'open-fb-groups',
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

    const session = await ensureConnectedForWebUser(message.userId, sender.tab?.id);
    // Keep device fresh without waiting behind long DOM scans.
    void serial(heartbeat).catch(() => {});

    if (message.action === 'get-sync-status') {
      const [status, minutes] = await Promise.all([
        getSyncStatusForUser(session.device.userId),
        getPostDelayMinutes(),
      ]);
      return { ...status, postDelayMinutes: minutes };
    }

    if (message.action === 'set-post-delay') {
      const minutes = Number(message.minutes);
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) {
        throw Error('Thời gian chờ phải từ 1 đến 1.440 phút.');
      }
      await chrome.storage.local.set({ postDelayMinutes: minutes });
      return { minutes };
    }

    if (message.action === 'stop-queue') {
      await clearQueueState();
      await publisher.cancel();
      return { stopped: true };
    }

    if (message.action === 'start-queue') {
      await recovery;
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
      const next = await serial(() =>
        nextQueuedItemId(typeof message.taskId === 'string' ? message.taskId : null)
      );
      if (!next) throw Error('Không có mục nào đang chờ thực thi cho tác vụ này.');
      await setQueueState({
        active: true,
        userId: session.device.userId,
        taskId: next.taskId,
        nextDueAt: null,
      });
      await publisher.start(next.itemId);
      return { started: true, itemId: next.itemId };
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
  void chrome.alarms.create('heartbeat', { periodInMinutes: 1 });
  void resumeAutoQueueIfDue();
});

chrome.runtime.onStartup.addListener(() => {
  void chrome.alarms.create('heartbeat', { periodInMinutes: 1 });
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
  if (message.action === 'browser-start' || message.action === 'browser-stop') {
    void (async () => {
      await recovery;
      if (message.action === 'browser-stop') {
        await clearQueueState();
        return publisher.cancel();
      }
      const session = await getSession();
      if (session) {
        await setQueueState({
          active: true,
          userId: session.device.userId,
          taskId: typeof message.taskId === 'string' ? message.taskId : null,
          nextDueAt: null,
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
      await chrome.alarms.create('heartbeat', { periodInMinutes: 1 });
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
      await notifyWebSyncUpdated();
      return res;
    }

    if (['pause', 'resume', 'cancel'].includes(message.action)) {
      if (message.action !== 'resume') {
        await clearQueueState();
        await publisher.cancel();
      }
      const res = await api(`/tasks/${message.taskId}/${message.action}`, 'POST');
      await notifyWebSyncUpdated();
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
