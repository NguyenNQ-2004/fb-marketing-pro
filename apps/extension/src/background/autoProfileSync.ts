import { readFacebookProfile } from './profileReader';
import { getSession } from '../storage/session';

const FACEBOOK_PATTERN = 'https://www.facebook.com/*';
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
  if (!await chrome.permissions.contains({ permissions: ['scripting'], origins: [FACEBOOK_PATTERN] })) return null;
  const facebookTabs = await chrome.tabs.query({ url: FACEBOOK_PATTERN });
  if (!facebookTabs.length) return null;
  const saved = await chrome.storage.local.get('autoProfileSnapshot');
  const previous = saved.autoProfileSnapshot as ProfileSnapshot | undefined;
  if (
    !options.force &&
    previous &&
    previous.userId === session.device.userId &&
    previous.id &&
    Date.now() - new Date(previous.syncedAt).getTime() < COOLDOWN_MS
  ) {
    return null;
  }
  const profile = await readFacebookProfile({ active: false, closeAfterRead: true });
  const synced = (await request('/profile-sync', 'POST', {
    displayName: profile.displayName,
    facebookUid: profile.facebookUid,
  })) as { id?: string } | null;
  const snapshot: ProfileSnapshot = {
    ...profile,
    id: synced?.id,
    userId: session.device.userId,
    syncedAt: new Date().toISOString(),
  };
  await chrome.storage.local.set({ autoProfileSnapshot: snapshot });
  return snapshot;
}
