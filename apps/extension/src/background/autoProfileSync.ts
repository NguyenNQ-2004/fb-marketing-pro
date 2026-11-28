import { readBrowserIdentity } from './browserIdentity';
import { getSession } from '../storage/session';

const COOLDOWN_MS = 5 * 60 * 1000;

export type ProfileSnapshot = {
  id?: string;
  userId?: string;
  displayName: string;
  facebookUid: string | null;
  profileUrl: string;
  syncedAt: string;
};

export async function syncOpenedFacebookProfile(
  request: (path: string, method?: string, body?: unknown) => Promise<any>,
  options: { force?: boolean } = {}
): Promise<ProfileSnapshot | null> {
  const session = await getSession();
  if (!session || new Date(session.expiresAt) <= new Date()) return null;
  const identity = options.force
    ? await readBrowserIdentity()
    : await readBrowserIdentity().catch(() => null);
  if (!identity) return null;
  const saved = await chrome.storage.local.get('autoProfileSnapshot');
  const previous = saved.autoProfileSnapshot as ProfileSnapshot | undefined;
  if (
    !options.force &&
    previous &&
    previous.userId === session.device.userId &&
    previous.facebookUid === identity.facebookUid &&
    previous.id &&
    Date.now() - new Date(previous.syncedAt).getTime() < COOLDOWN_MS
  ) {
    return null;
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
  };
  const synced = (await request('/profile-sync', 'POST', {
    displayName: profile.displayName,
    facebookUid: profile.facebookUid,
  })) as { id?: string; displayName?: string } | null;
  const snapshot: ProfileSnapshot = {
    ...profile,
    displayName: synced?.displayName ?? profile.displayName,
    id: synced?.id,
    userId: session.device.userId,
    syncedAt: new Date().toISOString(),
  };
  await chrome.storage.local.set({ autoProfileSnapshot: snapshot });
  return snapshot;
}
