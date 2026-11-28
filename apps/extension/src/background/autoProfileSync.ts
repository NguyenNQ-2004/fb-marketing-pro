import { readBrowserIdentity } from './browserIdentity';
import { getSession } from '../storage/session';

const COOLDOWN_MS = 5 * 60 * 1000;
const ENRICH_RETRY_MS = 60 * 1000;

export type ProfileSnapshot = {
  id?: string;
  userId?: string;
  displayName: string;
  facebookUid: string | null;
  profileUrl: string;
  avatarUrl?: string | null;
  syncedAt: string;
  lastEnrichAttemptAt?: string;
};

export async function syncOpenedFacebookProfile(
  request: (path: string, method?: string, body?: unknown) => Promise<any>,
  options: { force?: boolean } = {}
): Promise<ProfileSnapshot | null> {
  const session = await getSession();
  if (!session || new Date(session.expiresAt) <= new Date()) return null;

  const saved = await chrome.storage.local.get('autoProfileSnapshot');
  const previous = saved.autoProfileSnapshot as ProfileSnapshot | undefined;
  const sameUser = Boolean(previous && previous.userId === session.device.userId && previous.id);

  // Quick cookie/open-tab identity check first
  const quickIdentity = options.force
    ? await readBrowserIdentity({ openProfileIfMissing: true })
    : await readBrowserIdentity({ openProfileIfMissing: false }).catch(() => null);
  if (!quickIdentity) return null;

  const needsNameOrAvatar =
    quickIdentity.displayName.startsWith('Facebook #') ||
    !quickIdentity.avatarUrl ||
    (sameUser && previous?.facebookUid === quickIdentity.facebookUid && (!previous?.avatarUrl || previous.displayName.startsWith('Facebook #')));

  const enrichCooldownElapsed =
    !previous?.lastEnrichAttemptAt ||
    Date.now() - new Date(previous.lastEnrichAttemptAt).getTime() >= ENRICH_RETRY_MS;

  if (
    !options.force &&
    sameUser &&
    previous?.facebookUid === quickIdentity.facebookUid &&
    !previous.displayName.startsWith('Facebook #') &&
    Boolean(previous.avatarUrl) &&
    Date.now() - new Date(previous.syncedAt).getTime() < COOLDOWN_MS
  ) {
    return null;
  }

  let identity = quickIdentity;
  let enrichAttemptedAt = previous?.lastEnrichAttemptAt;
  if (!options.force && needsNameOrAvatar && enrichCooldownElapsed) {
    enrichAttemptedAt = new Date().toISOString();
    identity =
      (await readBrowserIdentity({ openProfileIfMissing: true }).catch(() => quickIdentity)) ??
      quickIdentity;
  } else if (options.force) {
    enrichAttemptedAt = new Date().toISOString();
  }

  const profile = {
    ...identity,
    displayName:
      previous &&
      identity.displayName.startsWith('Facebook #') &&
      previous.userId === session.device.userId &&
      previous.facebookUid === identity.facebookUid &&
      !previous.displayName.startsWith('Facebook #')
        ? previous.displayName
        : identity.displayName,
    avatarUrl:
      identity.avatarUrl ??
      (previous &&
      previous.userId === session.device.userId &&
      previous.facebookUid === identity.facebookUid
        ? previous.avatarUrl ?? null
        : null),
  };

  if (
    !options.force &&
    sameUser &&
    previous?.facebookUid === profile.facebookUid &&
    previous.displayName === profile.displayName &&
    (previous.avatarUrl ?? null) === (profile.avatarUrl ?? null) &&
    Date.now() - new Date(previous.syncedAt).getTime() < COOLDOWN_MS
  ) {
    if (enrichAttemptedAt && enrichAttemptedAt !== previous.lastEnrichAttemptAt) {
      await chrome.storage.local.set({
        autoProfileSnapshot: { ...previous, lastEnrichAttemptAt: enrichAttemptedAt },
      });
    }
    return null;
  }

  const synced = (await request('/profile-sync', 'POST', {
    displayName: profile.displayName,
    facebookUid: profile.facebookUid,
    avatarUrl: profile.avatarUrl ?? null,
  })) as { id?: string; displayName?: string; avatarUrl?: string | null } | null;
  const snapshot: ProfileSnapshot = {
    ...profile,
    displayName: synced?.displayName ?? profile.displayName,
    avatarUrl: synced?.avatarUrl ?? profile.avatarUrl ?? null,
    id: synced?.id,
    userId: session.device.userId,
    syncedAt: new Date().toISOString(),
    lastEnrichAttemptAt: enrichAttemptedAt,
  };
  await chrome.storage.local.set({ autoProfileSnapshot: snapshot });
  return snapshot;
}
