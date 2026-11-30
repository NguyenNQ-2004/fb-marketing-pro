import { readFacebookGroups } from './groupReader';
import { getSession } from '../storage/session';
import type { ProfileSnapshot } from './autoProfileSync';
import { readBrowserIdentity } from './browserIdentity';

const FACEBOOK_PATTERN = 'https://www.facebook.com/*';
const COOLDOWN_MS = 30 * 60 * 1000;
const STATUS_KEY = 'autoGroupSyncStateByUser';

export type StoredSyncStatus = {
  syncedAt: string | null;
  readCount: number;
  insertedCount: number;
  updatedCount: number;
  skippedCount: number;
  complete: boolean;
  lastError: string | null;
  facebookProfileName: string | null;
  facebookAccountId: string | null;
};

const EMPTY_STATUS: StoredSyncStatus = {
  syncedAt: null,
  readCount: 0,
  insertedCount: 0,
  updatedCount: 0,
  skippedCount: 0,
  complete: false,
  lastError: null,
  facebookProfileName: null,
  facebookAccountId: null,
};

async function loadStatusMap(): Promise<Record<string, StoredSyncStatus>> {
  const saved = await chrome.storage.local.get(STATUS_KEY);
  const raw = saved[STATUS_KEY];
  return raw && typeof raw === 'object' ? (raw as Record<string, StoredSyncStatus>) : {};
}

export async function getSyncStatusForUser(userId: string): Promise<StoredSyncStatus> {
  const map = await loadStatusMap();
  return map[userId] ?? { ...EMPTY_STATUS };
}

async function saveSyncStatusForUser(userId: string, status: StoredSyncStatus): Promise<void> {
  const map = await loadStatusMap();
  map[userId] = status;
  await chrome.storage.local.set({ [STATUS_KEY]: map });
}

export async function syncOpenedFacebookGroups(
  request: (path: string, method?: string, body?: unknown) => Promise<any>,
  options: { force?: boolean; profile?: ProfileSnapshot | null } = {}
): Promise<number> {
  const session = await getSession();
  if (!session || new Date(session.expiresAt) <= new Date()) return 0;
  if (!await chrome.permissions.contains({ permissions: ['scripting'], origins: [FACEBOOK_PATTERN] })) return 0;
  // Passive sync observes the list the person already opened. Only an explicit
  // scan action may create a new Facebook tab.
  const joinedTabs = await chrome.tabs.query({ url: 'https://www.facebook.com/groups/joins*' });
  if (!joinedTabs.length && !options.force) return 0;

  const userId = session.device.userId;
  const savedLocal = await chrome.storage.local.get('autoProfileSnapshot');
  const snapshot =
    options.profile ??
    (savedLocal.autoProfileSnapshot as ProfileSnapshot | undefined);
  const profileForUser = snapshot?.userId === userId ? snapshot : undefined;
  const currentIdentity = await readBrowserIdentity().catch(() => null);
  if (!profileForUser?.id || !currentIdentity ||
      profileForUser.facebookUid !== currentIdentity.facebookUid) {
    if (options.force) throw Error('Hồ sơ Facebook đang đăng nhập chưa được đồng bộ với web. Hãy thử lại sau khi mở web.');
    return 0;
  }

  const previous = await getSyncStatusForUser(userId);
  const currentAccountId = profileForUser?.id ?? null;
  if (
    !options.force &&
    previous.syncedAt &&
    previous.facebookAccountId === currentAccountId &&
    Date.now() - new Date(previous.syncedAt).getTime() < COOLDOWN_MS
  ) {
    return 0;
  }

  try {
    const result = await readFacebookGroups('scan-groups', undefined, { closeAfterRead: true });
    let insertedCount = 0;
    let updatedCount = 0;
    let skippedCount = 0;
    let resolvedAccountId: string | null = currentAccountId;

    for (let i = 0; i < result.groups.length; i += 500) {
      const chunk = result.groups.slice(i, i + 500);
      const syncRes = (await request('/groups-sync', 'POST', {
        facebookAccountId: resolvedAccountId,
        profile: profileForUser
          ? {
              displayName: profileForUser.displayName,
              facebookUid: profileForUser.facebookUid,
              avatarUrl: profileForUser.avatarUrl ?? null,
            }
          : null,
        rows: chunk.map((g) => ({
          groupName: g.groupName,
          groupUrl: g.groupUrl,
          groupUid: g.groupUid,
          avatarUrl: g.avatarUrl ?? null,
        })),
      })) as {
        facebookAccountId?: string | null;
        insertedCount?: number;
        updatedCount?: number;
        skippedCount?: number;
      } | null;

      if (syncRes?.facebookAccountId) resolvedAccountId = syncRes.facebookAccountId;
      insertedCount += syncRes?.insertedCount ?? 0;
      updatedCount += syncRes?.updatedCount ?? 0;
      skippedCount += syncRes?.skippedCount ?? 0;
    }

    const nextStatus: StoredSyncStatus = {
      syncedAt: new Date().toISOString(),
      readCount: result.groups.length,
      insertedCount,
      updatedCount,
      skippedCount,
      complete: Boolean(result.complete),
      lastError: null,
      facebookProfileName: profileForUser?.displayName ?? previous.facebookProfileName,
      facebookAccountId: resolvedAccountId,
    };
    await saveSyncStatusForUser(userId, nextStatus);
    await chrome.storage.local.set({
      autoGroupsSyncedAt: nextStatus.syncedAt,
      autoGroupCount: result.groups.length,
    });
    return result.groups.length;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Không đồng bộ được nhóm.';
    await saveSyncStatusForUser(userId, {
      ...previous,
      lastError: message,
      facebookProfileName: profileForUser?.displayName ?? previous.facebookProfileName,
      facebookAccountId: currentAccountId ?? previous.facebookAccountId,
    });
    if (options.force) throw err;
    return 0;
  }
}
