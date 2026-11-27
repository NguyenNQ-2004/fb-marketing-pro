import { normalizeFacebookGroupUrl } from '../utils/validation';
export type FacebookGroupRead = { groupName: string; groupUrl: string; groupUid: string | null };
const extensionId = 'jfpdjcolhdoepjofifnjfhpfmlcdlnhh';
async function extensionRequest(userId: string, action: 'resolve-group' | 'scan-groups' | 'read-profile', url?: string): Promise<any> {
  const runtime = (window as unknown as { chrome?: { runtime?: {
    lastError?: { message?: string };
    sendMessage: (id: string, message: unknown, callback: (response: any) => void) => void;
  } } }).chrome?.runtime;
  if (!runtime?.sendMessage) throw Error('Cài/cập nhật extension 1.5.1, mở extension để tự kết nối và cho phép đọc Facebook trước.');
  const data = await new Promise<any>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(Error('Đọc Facebook quá thời gian. Kiểm tra tab Facebook rồi thử lại.')), 30000);
    try { runtime.sendMessage(extensionId, { action, userId, url }, response => {
      window.clearTimeout(timer);
      if (runtime.lastError || !response) { reject(Error('Không kết nối được extension. Hãy cài/cập nhật bản 1.5.1, bấm Reload rồi mở extension để tự kết nối.')); return; }
      if (!response.ok) { reject(Error(response.error ?? 'Không đọc được Facebook.')); return; }
      resolve(response.data);
    }); } catch { window.clearTimeout(timer); reject(Error('Không kết nối được extension.')); }
  });
  return data;
}
export type BrowserFacebookProfile = { displayName: string; facebookUid: string | null; profileUrl: string };
export async function readProfileFromBrowser(userId: string): Promise<BrowserFacebookProfile> {
  const data = await extensionRequest(userId, 'read-profile');
  if (typeof data?.displayName !== 'string' || !data.displayName.trim() || data.displayName.length > 500 || typeof data.profileUrl !== 'string') throw Error('Hồ sơ đọc được không hợp lệ.');
  const url = new URL(data.profileUrl);
  if (url.origin !== 'https://www.facebook.com' || url.username || url.password || url.hash || !(url.pathname === '/profile.php' && /^\d+$/.test(url.searchParams.get('id') ?? '') || /^\/[^/]+$/.test(url.pathname) && !url.search)) throw Error('Link hồ sơ không hợp lệ.');
  if (data.facebookUid !== null && (typeof data.facebookUid !== 'string' || !/^\d+$/.test(data.facebookUid))) throw Error('Facebook UID không hợp lệ.');
  return { displayName: data.displayName.trim(), profileUrl: url.href, facebookUid: data.facebookUid };
}
export async function readGroupsFromBrowser(userId: string, action: 'resolve-group' | 'scan-groups', url?: string): Promise<FacebookGroupRead[]> {
  const data = await extensionRequest(userId, action, url);
  if (!Array.isArray(data?.groups) || data.groups.length > 2000) throw Error('Dữ liệu nhóm không hợp lệ.');
  return data.groups.map((row: any) => {
    const groupUrl = typeof row.groupUrl === 'string' ? normalizeFacebookGroupUrl(row.groupUrl) : null;
    if (!groupUrl || typeof row.groupName !== 'string' || !row.groupName.trim() || row.groupName.length > 500) throw Error('Extension trả về thông tin nhóm không hợp lệ.');
    return { groupName: row.groupName.trim(), groupUrl, groupUid: groupUrl.match(/\/groups\/(\d+)$/)?.[1] ?? null };
  });
}
