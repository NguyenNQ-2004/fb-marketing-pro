import { readFacebookGroups } from './groupReader';
import { getSession } from '../storage/session';

const FACEBOOK_PATTERN = 'https://www.facebook.com/*';
const COOLDOWN_MS = 30 * 60 * 1000;

export async function syncOpenedFacebookGroups(request: (path: string, method?: string, body?: unknown) => Promise<unknown>) {
  const session = await getSession();
  if (!session || new Date(session.expiresAt) <= new Date()) return;
  if (!await chrome.permissions.contains({ permissions: ['scripting'], origins: [FACEBOOK_PATTERN] })) return;
  const facebookTabs = await chrome.tabs.query({ url: FACEBOOK_PATTERN });
  if (!facebookTabs.length) return;
  const { autoGroupsSyncedAt } = await chrome.storage.local.get('autoGroupsSyncedAt');
  if (typeof autoGroupsSyncedAt === 'string' && Date.now() - new Date(autoGroupsSyncedAt).getTime() < COOLDOWN_MS) return;
  const result = await readFacebookGroups('scan-groups');
  await request('/groups-sync', 'POST', { rows: result.groups });
  await chrome.storage.local.set({ autoGroupsSyncedAt: new Date().toISOString(), autoGroupCount: result.groups.length });
}
