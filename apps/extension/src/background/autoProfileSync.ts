import { readFacebookProfile } from './profileReader';
import { getSession } from '../storage/session';

const FACEBOOK_PATTERN = 'https://www.facebook.com/*';
const COOLDOWN_MS = 5 * 60 * 1000;

type ProfileSnapshot = {
  displayName: string;
  facebookUid: string | null;
  profileUrl: string;
  syncedAt: string;
};

export async function syncOpenedFacebookProfile(request: (path: string, method?: string, body?: unknown) => Promise<unknown>) {
  const session = await getSession();
  if (!session || new Date(session.expiresAt) <= new Date()) return null;
  if (!await chrome.permissions.contains({ permissions: ['scripting'], origins: [FACEBOOK_PATTERN] })) return null;
  const facebookTabs = await chrome.tabs.query({ url: FACEBOOK_PATTERN });
  if (!facebookTabs.length) return null;
  const saved = await chrome.storage.local.get('autoProfileSnapshot');
  const previous = saved.autoProfileSnapshot as ProfileSnapshot | undefined;
  if (previous && Date.now() - new Date(previous.syncedAt).getTime() < COOLDOWN_MS) return null;
  const profile = await readFacebookProfile({ active: false, closeAfterRead: true });
  await request('/profile-sync', 'POST', { displayName: profile.displayName, facebookUid: profile.facebookUid });
  await chrome.storage.local.set({ autoProfileSnapshot: { ...profile, syncedAt: new Date().toISOString() } satisfies ProfileSnapshot });
  return profile;
}
