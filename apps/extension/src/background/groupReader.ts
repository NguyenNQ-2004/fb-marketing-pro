import { normalizeFacebookGroupUrl } from '@fb-marketing-pro/shared';

export type ReadGroup = { groupName: string; groupUrl: string; groupUid: string | null };
const reserved = new Set(['feed', 'joins', 'discover', 'create', 'notifications', 'search', 'you']);
export async function readFacebookGroups(action: 'resolve-group' | 'scan-groups', rawUrl?: string) {
  if (!await chrome.permissions.contains({ permissions: ['scripting'], origins: ['https://www.facebook.com/*'] }))
    throw Error('Mở extension, bấm “Cho phép đọc nhóm Facebook” một lần rồi thử lại.');
  const normalized = action === 'resolve-group' ? normalizeFacebookGroupUrl(rawUrl ?? '') : null;
  if (action === 'resolve-group' && (!normalized || reserved.has(new URL(normalized).pathname.split('/')[2].toLowerCase()))) throw Error('Đường dẫn nhóm không hợp lệ.');
  const url = normalized ?? 'https://www.facebook.com/groups/joins/';
  const existing = action === 'scan-groups' ? (await chrome.tabs.query({ url: 'https://www.facebook.com/groups/joins*' }))[0] : undefined;
  const tab = existing ?? await chrome.tabs.create({ url, active: true });
  if (!tab.id) throw Error('Không mở được tab Facebook.');
  await chrome.tabs.update(tab.id, { active: true });
  const deadline = Date.now() + 30000;
  while ((await chrome.tabs.get(tab.id)).status !== 'complete') {
    if (Date.now() > deadline) throw Error('Facebook tải quá lâu. Hãy mở tab Facebook và thử lại.');
    await new Promise(resolve => setTimeout(resolve, 400));
  }
  const results = await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: 'ISOLATED', args: [action],
    func: async (mode: string) => {
      const visible = (node: Element) => node.getClientRects().length > 0 && getComputedStyle(node).visibility !== 'hidden';
      const clean = (value: string) => value.replace(/\s+/g, ' ').trim();
      const guard = () => {
        if (location.hostname !== 'www.facebook.com' || /login|checkpoint|challenge/i.test(location.pathname) || [...document.querySelectorAll('input[type=password]')].some(visible)) throw Error('Hãy đăng nhập Facebook và xử lý yêu cầu xác nhận trong tab Facebook trước.');
        if (mode === 'scan-groups' && !/^\/groups\/joins\/?$/.test(location.pathname)) throw Error('Hãy mở trang Nhóm của bạn trên Facebook rồi thử lại.');
      };
      const normalize = (href: string) => {
        try { const u = new URL(href, location.href); const m = u.pathname.match(/^\/groups\/([^/]+)\/?$/);
          if (u.hostname !== 'www.facebook.com' || !m || ['feed','joins','discover','create','notifications','search','you'].includes(m[1].toLowerCase())) return null;
          return `https://www.facebook.com/groups/${m[1]}`;
        } catch { return null; }
      };
      const group = (groupUrl: string, groupName: string) => ({ groupName, groupUrl, groupUid: groupUrl.match(/\/groups\/(\d+)$/)?.[1] ?? null });
      guard();
      if (mode === 'resolve-group') {
        for (let attempt = 0; attempt < 20; attempt++) {
          guard();
          const groupUrl = normalize(location.href.split('?')[0].split('#')[0]);
          const names = [...new Set([...document.querySelectorAll('[role=main] h1, [role=main] [role=heading][aria-level="1"]')].filter(visible).map(n => clean(n.textContent ?? '')).filter(n => n.length > 0 && n.length <= 500))];
          if (groupUrl && names.length === 1 && !/^(Facebook|Groups|Nhóm)$/i.test(names[0])) return { groups: [group(groupUrl, names[0])], complete: false };
          await new Promise(resolve => setTimeout(resolve, 500));
        }
        throw Error('Không đọc được tên nhóm rõ ràng. Kiểm tra quyền xem nhóm trong tab Facebook rồi thử lại.');
      }
      const found = new Map<string, ReturnType<typeof group>>();
      let idle = 0;
      for (let attempt = 0; attempt < 30; attempt++) {
        guard();
        const before = found.size;
        const main = document.querySelector('[role=main]');
        if (!main) { await new Promise(resolve => setTimeout(resolve, 700)); continue; }
        for (const anchor of main.querySelectorAll<HTMLAnchorElement>('a[href]')) {
          const groupUrl = normalize(anchor.href);
          const groupName = clean(anchor.querySelector('h2,h3,[role=heading]')?.textContent || anchor.innerText.split('\n').find(line => line.trim()) || anchor.getAttribute('aria-label') || '');
          if (groupUrl && visible(anchor) && groupName.length > 0 && groupName.length <= 500 && !/^(Visit|View group|Join|Tham gia|Truy cập|Xem nhóm)$/i.test(groupName)) found.set(groupUrl, group(groupUrl, groupName));
          if (found.size >= 2000) break;
        }
        idle = found.size === before ? idle + 1 : 0;
        if (found.size >= 2000 || idle >= 4 && found.size > 0) break;
        // Read only the ordinary joined-groups view; never join/leave/post.
        const scrollable = [...main.querySelectorAll<HTMLElement>('div')].find(n => n.scrollHeight > n.clientHeight + 200 && /auto|scroll/.test(getComputedStyle(n).overflowY));
        if (scrollable) scrollable.scrollBy(0, Math.max(500, scrollable.clientHeight));
        else window.scrollBy(0, Math.max(500, window.innerHeight));
        await new Promise(resolve => setTimeout(resolve, 700));
      }
      if (!found.size) throw Error('Chưa đọc được nhóm nào. Mở mục Nhóm của bạn, đợi Facebook tải danh sách rồi thử lại.');
      return { groups: [...found.values()], complete: false };
    },
  });
  if (!results[0]?.result) throw Error('Không đọc được dữ liệu nhóm từ Facebook.');
  return results[0].result as { groups: ReadGroup[]; complete: boolean };
}
