import { LATEST_EXTENSION_VERSION } from '../config/extensionRelease';
import { normalizeFacebookGroupUrl } from '../utils/validation';
import { getDesktopBridge } from './desktopBridge';
export type FacebookGroupRead = { groupName: string; groupUrl: string; groupUid: string | null; avatarUrl?: string | null };
export type BrowserFacebookProfile = { displayName: string; facebookUid: string | null; profileUrl: string; avatarUrl?: string | null };
export type ExtensionQueueState = {
  active: boolean;
  userId: string | null;
  taskId: string | null;
  sourceTaskId: string | null;
  nextDueAt: number | null;
  groupsPerBatch?: number;
  loopEnabled: boolean;
  loopDelayMinutes: number;
  loopRound: number;
  waitingNextRound: boolean;
  lastLoopError: string | null;
  networkRetries?: number;
  parallelTaskIds?: string[];
  accountOptions?: Record<string, { minutes: number; antiSpamEnabled: boolean; loopEnabled: boolean; loopDelayMinutes: number }>;
};

export type ExtensionSafetyLock = {
  locked: boolean;
  reason: 'RESTRICTION' | 'AUTH_REQUIRED' | 'CONSECUTIVE_FAILURES';
  message: string;
  lockedAt: string;
  facebookUid: string | null;
};

export type ExtensionSyncStatus = {
  activeAccountIds?: string[];
  syncedAt: string | null;
  readCount: number;
  insertedCount: number;
  updatedCount: number;
  skippedCount: number;
  complete: boolean;
  lastError: string | null;
  facebookProfileName: string | null;
  facebookAccountId: string | null;
  postDelayMinutes: number;
  groupsPerBatch?: number;
  antiSpamEnabled?: boolean;
  extensionVersion?: string | null;
  queue?: ExtensionQueueState | null;
  safetyLock?: ExtensionSafetyLock | null;
};

const extensionId = 'jfpdjcolhdoepjofifnjfhpfmlcdlnhh';
type BridgeAction =
  | 'resolve-group'
  | 'scan-groups'
  | 'read-profile'
  | 'sync-profile-now'
  | 'get-sync-status'
  | 'set-post-delay'
  | 'set-anti-spam'
  | 'set-loop-config'
  | 'start-queue'
  | 'stop-queue'
  | 'clear-safety-lock'
  | 'open-fb-groups'
  | 'cache-media-chunk'
  | 'cache-media-end';

const TIMEOUT_BY_ACTION: Record<BridgeAction, number> = {
  'scan-groups': 90000,
  'resolve-group': 35000,
  'read-profile': 35000,
  'sync-profile-now': 35000,
  'get-sync-status': 10000,
  'set-post-delay': 10000,
  'set-anti-spam': 10000,
  'set-loop-config': 10000,
  'start-queue': 15000,
  'stop-queue': 15000,
  'clear-safety-lock': 10000,
  'open-fb-groups': 10000,
  'cache-media-chunk': 10000,
  'cache-media-end': 10000,
};

async function extensionRequest(userId: string, action: BridgeAction, payload: Record<string, unknown> = {}): Promise<any> {
  const runtime = (window as unknown as { chrome?: { runtime?: {
    lastError?: { message?: string };
    sendMessage: (id: string, message: unknown, callback: (response: any) => void) => void;
  } } }).chrome?.runtime;
  if (!runtime?.sendMessage) throw Error(`Cài/cập nhật extension ${LATEST_EXTENSION_VERSION}, mở extension để tự kết nối và cho phép đọc Facebook trước.`);
  const data = await new Promise<any>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(Error('Đọc Facebook quá thời gian. Kiểm tra phiên Facebook trong Chrome rồi thử lại.')), TIMEOUT_BY_ACTION[action]);
    try { runtime.sendMessage(extensionId, { action, userId, ...payload }, response => {
      window.clearTimeout(timer);
      if (runtime.lastError || !response) { reject(Error(`Không kết nối được extension. Hãy cài/cập nhật bản ${LATEST_EXTENSION_VERSION}, bấm Reload rồi mở extension để tự kết nối.`)); return; }
      if (!response.ok) { reject(Error(response.error ?? 'Không đọc được Facebook.')); return; }
      resolve(response.data);
    }); } catch { window.clearTimeout(timer); reject(Error('Không kết nối được extension.')); }
  });
  return data;
}

function cleanAvatarUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('https://') || trimmed.length > 2048) return null;
  return trimmed;
}

export async function readProfileFromBrowser(userId: string, accountId?: string | null): Promise<BrowserFacebookProfile> {
  const desktop = getDesktopBridge();
  if (desktop && accountId) {
    const data = await desktop.syncProfileFromBrowser(accountId);
    if (!data) throw Error('Chưa đọc được hồ sơ Facebook từ trình duyệt.');
    return data;
  }
  const data = await extensionRequest(userId, 'read-profile');
  if (typeof data?.displayName !== 'string' || !data.displayName.trim() || data.displayName.length > 500 || typeof data.profileUrl !== 'string') throw Error('Hồ sơ đọc được không hợp lệ.');
  const url = new URL(data.profileUrl);
  if (url.origin !== 'https://www.facebook.com' || url.username || url.password || url.hash || !(url.pathname === '/profile.php' && /^\d+$/.test(url.searchParams.get('id') ?? '') || /^\/[^/]+$/.test(url.pathname) && !url.search)) throw Error('Link hồ sơ không hợp lệ.');
  if (data.facebookUid !== null && (typeof data.facebookUid !== 'string' || !/^\d+$/.test(data.facebookUid))) throw Error('Facebook UID không hợp lệ.');
  return {
    displayName: data.displayName.trim(),
    profileUrl: url.href,
    facebookUid: data.facebookUid,
    avatarUrl: cleanAvatarUrl(data.avatarUrl),
  };
}

export async function syncProfileWithExtension(userId: string, accountId?: string | null): Promise<BrowserFacebookProfile | null> {
  const desktop = getDesktopBridge();
  if (desktop && accountId) {
    return await desktop.syncProfileFromBrowser(accountId);
  }
  const data = await extensionRequest(userId, 'sync-profile-now');
  if (!data || typeof data.displayName !== 'string') return null;
  return {
    displayName: data.displayName.trim(),
    profileUrl: typeof data.profileUrl === 'string' ? data.profileUrl : '',
    facebookUid: typeof data.facebookUid === 'string' ? data.facebookUid : null,
    avatarUrl: cleanAvatarUrl(data.avatarUrl),
  };
}

function parseGroupRows(data: any): FacebookGroupRead[] {
  if (!Array.isArray(data?.groups) || data.groups.length > 2000) throw Error('Dữ liệu nhóm không hợp lệ.');
  return data.groups.map((row: any) => {
    const groupUrl = typeof row.groupUrl === 'string' ? normalizeFacebookGroupUrl(row.groupUrl) : null;
    if (!groupUrl || typeof row.groupName !== 'string' || !row.groupName.trim() || row.groupName.length > 500) throw Error('Extension trả về thông tin nhóm không hợp lệ.');
    return {
      groupName: row.groupName.trim(),
      groupUrl,
      groupUid: groupUrl.match(/\/groups\/(\d+)$/)?.[1] ?? null,
      avatarUrl: cleanAvatarUrl(row.avatarUrl),
    };
  });
}

export async function readGroupsFromBrowser(userId: string, action: 'resolve-group' | 'scan-groups', url?: string, accountId?: string | null): Promise<FacebookGroupRead[]> {
  const desktop = getDesktopBridge();
  if (desktop && action === 'scan-groups') {
    const res = await desktop.scanGroupsForAccount(accountId ?? null);
    return parseGroupRows(res);
  }
  const data = await extensionRequest(userId, action, { url });
  return parseGroupRows(data);
}

export async function scanGroupsWithMeta(userId: string, accountId?: string | null): Promise<{ groups: FacebookGroupRead[]; complete: boolean; profile: BrowserFacebookProfile | null }> {
  const desktop = getDesktopBridge();
  if (desktop) {
    const data = await desktop.scanGroupsForAccount(accountId ?? null);
    return {
      groups: parseGroupRows(data),
      complete: Boolean(data?.complete),
      profile:
        data?.profile && typeof data.profile.displayName === 'string'
          ? { ...data.profile, avatarUrl: cleanAvatarUrl(data.profile.avatarUrl) }
          : null,
    };
  }
  const data = await extensionRequest(userId, 'scan-groups', { includeProfile: true });
  return {
    groups: parseGroupRows(data),
    complete: Boolean(data?.complete),
    profile:
      data?.profile && typeof data.profile.displayName === 'string'
        ? { ...data.profile, avatarUrl: cleanAvatarUrl(data.profile.avatarUrl) }
        : null,
  };
}

export async function getExtensionSyncStatus(userId: string): Promise<ExtensionSyncStatus | null> {
  const desktop = getDesktopBridge();
  if (desktop) {
    try {
      return await desktop.getRunnerStatus();
    } catch {
      return null;
    }
  }
  try {
    const data = await extensionRequest(userId, 'get-sync-status');
    return data ?? null;
  } catch {
    return null;
  }
}

export async function setExtensionPostDelay(userId: string, minutes: number): Promise<void> {
  const desktop = getDesktopBridge();
  if (desktop) {
    await desktop.setPostDelay(minutes);
    return;
  }
  await extensionRequest(userId, 'set-post-delay', { minutes });
}

export async function setExtensionGroupsPerBatch(count: number): Promise<void> {
  const desktop = getDesktopBridge();
  if (desktop) {
    await desktop.setGroupsPerBatch(count);
  }
}

export async function setExtensionAntiSpam(userId: string, enabled: boolean): Promise<void> {
  const desktop = getDesktopBridge();
  if (desktop) {
    await desktop.setAntiSpam(enabled);
    return;
  }
  await extensionRequest(userId, 'set-anti-spam', { enabled });
}

export async function setExtensionLoopConfig(
  userId: string,
  loopEnabled: boolean,
  loopDelayMinutes: number,
  taskId?: string | null
): Promise<ExtensionQueueState | null> {
  const desktop = getDesktopBridge();
  if (desktop) {
    return (await desktop.setLoopConfig(loopEnabled, loopDelayMinutes, taskId)) ?? null;
  }
  const data = await extensionRequest(userId, 'set-loop-config', {
    loopEnabled,
    loopDelayMinutes,
    ...(taskId ? { taskId } : {}),
  });
  return data?.queue ?? null;
}

export async function startExtensionTaskQueue(
  userId: string,
  taskId: string,
  minutes?: number,
  options?: { loopEnabled?: boolean; loopDelayMinutes?: number; antiSpamEnabled?: boolean; groupsPerBatch?: number }
): Promise<void> {
  const desktop = getDesktopBridge();
  if (desktop) {
    await desktop.startQueue(taskId, {
      ...(minutes !== undefined ? { minutes } : {}),
      ...(options?.loopEnabled !== undefined ? { loopEnabled: options.loopEnabled } : {}),
      ...(options?.loopDelayMinutes !== undefined
        ? { loopDelayMinutes: options.loopDelayMinutes }
        : {}),
      ...(options?.antiSpamEnabled !== undefined
        ? { antiSpamEnabled: options.antiSpamEnabled }
        : {}),
      ...(options?.groupsPerBatch !== undefined
        ? { groupsPerBatch: options.groupsPerBatch }
        : {}),
    });
    return;
  }
  await extensionRequest(userId, 'start-queue', {
    taskId,
    ...(minutes !== undefined ? { minutes } : {}),
    ...(options?.loopEnabled !== undefined ? { loopEnabled: options.loopEnabled } : {}),
    ...(options?.loopDelayMinutes !== undefined
      ? { loopDelayMinutes: options.loopDelayMinutes }
      : {}),
    ...(options?.antiSpamEnabled !== undefined
      ? { antiSpamEnabled: options.antiSpamEnabled }
      : {}),
  });
}

export async function stopExtensionTaskQueue(userId: string): Promise<void> {
  const desktop = getDesktopBridge();
  if (desktop) {
    await desktop.stopQueue();
    return;
  }
  await extensionRequest(userId, 'stop-queue');
}

export async function clearExtensionSafetyLock(userId: string): Promise<void> {
  const desktop = getDesktopBridge();
  if (desktop) {
    await desktop.clearSafetyLock();
    return;
  }
  await extensionRequest(userId, 'clear-safety-lock');
}

export async function openFacebookGroupsJoins(userId: string, accountId?: string | null): Promise<void> {
  const desktop = getDesktopBridge();
  if (desktop) {
    if (!accountId) throw Error('Hãy chọn hồ sơ Facebook trước khi mở danh sách nhóm.');
    const result = await desktop.openProfileBrowser(accountId, 'groups');
    if (!result.ok) throw Error(result.error ?? 'Không mở được trình duyệt nhóm Facebook.');
    return;
  }
  await extensionRequest(userId, 'open-fb-groups');
}

/**
 * Mirrors an uploaded Blob straight into the local Extension IndexedDB cache so the extension
 * does not need to re-download the file from Supabase Storage during group publishing.
 */
export async function cacheMediaInExtension(
  userId: string,
  mediaId: string,
  blob: Blob,
  mimeType: string
): Promise<boolean> {
  if (!userId || !mediaId || blob.size <= 0 || blob.size > 24 * 1024 * 1024) return false;
  try {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const chunkSize = 512 * 1024;
    const chunks = Math.ceil(bytes.length / chunkSize);
    for (let i = 0; i < chunks; i++) {
      const slice = bytes.subarray(i * chunkSize, (i + 1) * chunkSize);
      let binary = '';
      for (let j = 0; j < slice.length; j += 8192) {
        binary += String.fromCharCode(...slice.subarray(j, j + 8192));
      }
      await extensionRequest(userId, 'cache-media-chunk', {
        mediaId,
        index: i,
        total: chunks,
        data: btoa(binary),
      });
    }
    await extensionRequest(userId, 'cache-media-end', {
      mediaId,
      mime: mimeType || blob.type || 'application/octet-stream',
      size: bytes.length,
    });
    return true;
  } catch {
    return false;
  }
}
