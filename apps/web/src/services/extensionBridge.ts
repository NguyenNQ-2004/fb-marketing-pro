import { normalizeFacebookGroupUrl } from '../utils/validation';
export type FacebookGroupRead = { groupName: string; groupUrl: string; groupUid: string | null };
const extensionId = 'jfpdjcolhdoepjofifnjfhpfmlcdlnhh';
export async function readGroupsFromBrowser(userId: string, action: 'resolve-group' | 'scan-groups', url?: string): Promise<FacebookGroupRead[]> {
  const runtime = (window as unknown as { chrome?: { runtime?: {
    lastError?: { message?: string };
    sendMessage: (id: string, message: unknown, callback: (response: any) => void) => void;
  } } }).chrome?.runtime;
  if (!runtime?.sendMessage) throw Error('Cài/cập nhật extension 1.2.0, ghép nối và cho phép đọc Facebook trước.');
  const data = await new Promise<any>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(Error('Đọc nhóm quá thời gian. Kiểm tra tab Facebook rồi thử lại.')), 90000);
    try { runtime.sendMessage(extensionId, { action, userId, url }, response => {
      window.clearTimeout(timer);
      if (runtime.lastError || !response) { reject(Error('Không kết nối được extension. Hãy cài/cập nhật bản 1.2.0, bấm Reload và ghép nối lại.')); return; }
      if (!response.ok) { reject(Error(response.error ?? 'Không đọc được nhóm Facebook.')); return; }
      resolve(response.data);
    }); } catch { window.clearTimeout(timer); reject(Error('Không kết nối được extension.')); }
  });
  if (!Array.isArray(data?.groups) || data.groups.length > 2000) throw Error('Dữ liệu nhóm không hợp lệ.');
  return data.groups.map((row: any) => {
    const groupUrl = typeof row.groupUrl === 'string' ? normalizeFacebookGroupUrl(row.groupUrl) : null;
    if (!groupUrl || typeof row.groupName !== 'string' || !row.groupName.trim() || row.groupName.length > 500) throw Error('Extension trả về thông tin nhóm không hợp lệ.');
    return { groupName: row.groupName.trim(), groupUrl, groupUid: groupUrl.match(/\/groups\/(\d+)$/)?.[1] ?? null };
  });
}
