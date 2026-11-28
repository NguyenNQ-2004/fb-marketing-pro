import { normalizeFacebookGroupUrl } from '@fb-marketing-pro/shared';

export type ReadGroup = {
  groupName: string;
  groupUrl: string;
  groupUid: string | null;
  avatarUrl: string | null;
};
const reserved = new Set(['feed', 'joins', 'discover', 'create', 'notifications', 'search', 'you']);

export async function readFacebookGroups(
  action: 'resolve-group' | 'scan-groups',
  rawUrl?: string,
  options: { closeAfterRead?: boolean } = {}
) {
  if (!await chrome.permissions.contains({ permissions: ['scripting'], origins: ['https://www.facebook.com/*'] })) {
    throw Error('Mở extension, bấm “Cho phép đọc Facebook” một lần rồi thử lại.');
  }
  const normalized = action === 'resolve-group' ? normalizeFacebookGroupUrl(rawUrl ?? '') : null;
  if (action === 'resolve-group' && (!normalized || reserved.has(new URL(normalized).pathname.split('/')[2].toLowerCase()))) {
    throw Error('Đường dẫn nhóm không hợp lệ.');
  }
  const url = normalized ?? 'https://www.facebook.com/groups/joins/';
  const existing = action === 'scan-groups'
    ? (await chrome.tabs.query({ url: 'https://www.facebook.com/groups/joins*' }))[0]
    : undefined;
  // Background sync must not interrupt the user's current tab. Chrome permits
  // DOM extraction in an inactive tab after the user granted Facebook access.
  const tab = existing ?? (await chrome.tabs.create({ url, active: false }));
  if (!tab.id) throw Error('Không mở được tab Facebook.');

  try {
    const deadline = Date.now() + 30000;
    while ((await chrome.tabs.get(tab.id)).status !== 'complete') {
      if (Date.now() > deadline) throw Error('Facebook tải quá lâu. Hãy mở tab Facebook và thử lại.');
      await new Promise((resolve) => setTimeout(resolve, 400));
    }

    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: 'ISOLATED',
      args: [action],
      func: async (mode: string) => {
        const visible = (node: Element) => node.getClientRects().length > 0 && getComputedStyle(node).visibility !== 'hidden';
        const clean = (value: string) => value.replace(/\s+/g, ' ').trim();
        const isJunkName = (name: string) =>
          !name ||
          name.length > 500 ||
          /^(Facebook|Groups|Nhóm|Visit|Visit group|View group|Open group|Leave group|Join|Join group|Joined|Truy cập|Truy cập nhóm|Xem nhóm|Mở nhóm|Vào nhóm|Rời khỏi nhóm|Tham gia|Tham gia nhóm|Đã tham gia)$/i.test(name) ||
          /^\d[\d.,KMBkmb\s]*\s*(thành viên|members?|bài viết|posts?)(\s|$)/i.test(name) ||
          /^(Hoạt động lần cuối|Last active)\b/i.test(name);

        const guard = () => {
          if (
            location.hostname !== 'www.facebook.com' ||
            /login|checkpoint|challenge/i.test(location.pathname) ||
            [...document.querySelectorAll('input[type=password]')].some(visible)
          ) {
            throw Error('Hãy đăng nhập Facebook và xử lý yêu cầu xác nhận trong tab Facebook trước.');
          }
          if (mode === 'scan-groups' && !/^\/groups\/joins\/?$/.test(location.pathname)) {
            throw Error('Hãy mở trang Nhóm của bạn trên Facebook rồi thử lại.');
          }
        };

        const normalize = (href: string) => {
          try {
            const u = new URL(href, location.href);
            const m = u.pathname.match(/^\/groups\/([^/]+)\/?$/);
            if (
              u.hostname !== 'www.facebook.com' ||
              !m ||
              ['feed', 'joins', 'discover', 'create', 'notifications', 'search', 'you'].includes(m[1].toLowerCase())
            ) {
              return null;
            }
            return `https://www.facebook.com/groups/${m[1]}`;
          } catch {
            return null;
          }
        };

        const getImgUrl = (node: Element): string => {
          if (node instanceof HTMLImageElement) return node.currentSrc || node.src || '';
          return (
            node.getAttribute('xlink:href') ||
            node.getAttribute('href') ||
            ((node as unknown as { href?: { baseVal?: string } }).href?.baseVal ?? '')
          );
        };

        const cleanThumbUrl = (raw: string): string | null => {
          const s = raw.trim();
          if (!s.startsWith('https://') || s.length > 2048) return null;
          if (!/(scontent|fbcdn\.net)/i.test(s) || /(rsrc\.php|emoji\.php|\/images\/emoji)/i.test(s)) {
            return null;
          }
          return s;
        };

        const pickThumb = (container: Element, maxTop?: number): string | null => {
          const candidates = [...container.querySelectorAll('img, svg image')]
            .filter(visible)
            .map((node) => {
              const src = cleanThumbUrl(getImgUrl(node));
              const rect = node.getBoundingClientRect();
              return { src, rect };
            })
            .filter(
              ({ src, rect }) =>
                Boolean(src) &&
                rect.width >= 24 &&
                rect.height >= 24 &&
                (maxTop === undefined || (rect.top >= -120 && rect.top <= maxTop))
            )
            .sort((a, b) => {
              const ratioA = Math.max(a.rect.width, a.rect.height) / Math.max(1, Math.min(a.rect.width, a.rect.height));
              const ratioB = Math.max(b.rect.width, b.rect.height) / Math.max(1, Math.min(b.rect.width, b.rect.height));
              const squareA = Number(ratioA <= 1.5 && a.rect.width <= 260);
              const squareB = Number(ratioB <= 1.5 && b.rect.width <= 260);
              if (squareA !== squareB) return squareB - squareA;
              return b.rect.width * b.rect.height - a.rect.width * a.rect.height;
            });
          return candidates[0]?.src ?? null;
        };

        const makeGroup = (groupUrl: string, groupName: string, avatarUrl: string | null = null) => ({
          groupName,
          groupUrl,
          groupUid: groupUrl.match(/\/groups\/(\d+)$/)?.[1] ?? null,
          avatarUrl,
        });

        guard();
        if (mode === 'resolve-group') {
          for (let attempt = 0; attempt < 20; attempt++) {
            guard();
            const groupUrl = normalize(location.href.split('?')[0].split('#')[0]);
            const main = document.querySelector('[role=main]');
            const h1Names = [...new Set([...document.querySelectorAll('[role=main] h1')].filter(visible).map((n) => clean(n.textContent ?? '')).filter((n) => !isJunkName(n)))];
            const headingNames = h1Names.length > 0 ? h1Names : [...new Set([...document.querySelectorAll('[role=main] [role=heading][aria-level="1"]')].filter(visible).map((n) => clean(n.textContent ?? '')).filter((n) => !isJunkName(n)))];
            if (groupUrl && headingNames.length === 1) {
              const avatarUrl = main ? pickThumb(main, 650) : null;
              return { groups: [makeGroup(groupUrl, headingNames[0], avatarUrl)], complete: false };
            }
            await new Promise((resolve) => setTimeout(resolve, 500));
          }
          throw Error('Không đọc được tên nhóm rõ ràng. Kiểm tra quyền xem nhóm trong tab Facebook rồi thử lại.');
        }

        const findCardThumb = (anchor: HTMLAnchorElement, groupUrl: string, main: Element): string | null => {
          const targetKey = groupUrl.toLowerCase();
          let node: HTMLElement | null = anchor;
          let fallbackThumb: string | null = null;
          for (let depth = 0; node && node !== main && depth < 6; depth++, node = node.parentElement) {
            const urls = new Set(
              [...node.querySelectorAll<HTMLAnchorElement>('a[href]')]
                .map((a) => normalize(a.href)?.toLowerCase())
                .filter((u): u is string => Boolean(u))
            );
            if (urls.size > 1 || (urls.size === 1 && !urls.has(targetKey))) break;
            const thumb = pickThumb(node);
            if (thumb) fallbackThumb = thumb;
          }
          return fallbackThumb;
        };

        const found = new Map<string, { group: ReturnType<typeof makeGroup>; quality: number }>();
        let idle = 0;
        for (let attempt = 0; attempt < 30; attempt++) {
          guard();
          const before = found.size;
          const main = document.querySelector('[role=main]');
          if (!main) {
            await new Promise((resolve) => setTimeout(resolve, 700));
            continue;
          }
          for (const anchor of main.querySelectorAll<HTMLAnchorElement>('a[href]')) {
            if (!visible(anchor)) continue;
            const groupUrl = normalize(anchor.href);
            if (!groupUrl) continue;

            const key = groupUrl.toLowerCase();
            const existingEntry = found.get(key);
            const cardThumb = findCardThumb(anchor, groupUrl, main);

            const headingText = clean(anchor.querySelector('h2,h3,[role=heading],strong')?.textContent ?? '');
            const lineText = anchor.innerText
              .split('\n')
              .map(clean)
              .find((line) => !isJunkName(line)) ?? '';
            const ariaText = clean(anchor.getAttribute('aria-label') ?? '');

            let groupName = '';
            let quality = 0;
            if (!isJunkName(headingText)) {
              groupName = headingText;
              quality = 3;
            } else if (!isJunkName(lineText)) {
              groupName = lineText;
              quality = anchor.getAttribute('role') === 'button' ? 1 : 2;
            } else if (!isJunkName(ariaText)) {
              groupName = ariaText;
              quality = 1;
            }

            if (!groupName) {
              if (existingEntry && cardThumb && !existingEntry.group.avatarUrl) {
                existingEntry.group.avatarUrl = cardThumb;
              }
              continue;
            }
            const mergedAvatar = cardThumb ?? existingEntry?.group.avatarUrl ?? null;
            if (!existingEntry || quality > existingEntry.quality) {
              found.set(key, { group: makeGroup(groupUrl, groupName, mergedAvatar), quality });
            } else if (mergedAvatar && !existingEntry.group.avatarUrl) {
              existingEntry.group.avatarUrl = mergedAvatar;
            }
            if (found.size >= 2000) break;
          }
          idle = found.size === before ? idle + 1 : 0;
          if (found.size >= 2000 || (idle >= 4 && found.size > 0)) break;
          // Read only the ordinary joined-groups view; never join/leave/post.
          const scrollable = [...main.querySelectorAll<HTMLElement>('div')].find(
            (n) => n.scrollHeight > n.clientHeight + 200 && /auto|scroll/.test(getComputedStyle(n).overflowY)
          );
          if (scrollable) scrollable.scrollBy(0, Math.max(500, scrollable.clientHeight));
          else window.scrollBy(0, Math.max(500, window.innerHeight));
          await new Promise((resolve) => setTimeout(resolve, 700));
        }
        if (!found.size) {
          throw Error('Chưa đọc được nhóm nào. Mở mục Nhóm của bạn, đợi Facebook tải danh sách rồi thử lại.');
        }
        return {
          groups: [...found.values()].map((entry) => entry.group),
          complete: false,
        };
      },
    });
    if (!results[0]?.result) throw Error('Không đọc được dữ liệu nhóm từ Facebook.');
    const rawResult = results[0].result as { groups: ReadGroup[]; complete: boolean };
    const dedup = new Map<string, ReadGroup>();
    for (const row of rawResult.groups) {
      const cleanUrl = normalizeFacebookGroupUrl(row.groupUrl);
      if (!cleanUrl || !row.groupName?.trim()) continue;
      const key = cleanUrl.toLowerCase();
      const rawAvatar =
        typeof row.avatarUrl === 'string' &&
        row.avatarUrl.startsWith('https://') &&
        row.avatarUrl.length <= 2048
          ? row.avatarUrl
          : null;
      const existingGroup = dedup.get(key);
      if (!existingGroup) {
        dedup.set(key, {
          groupName: row.groupName.trim(),
          groupUrl: cleanUrl,
          groupUid: cleanUrl.match(/\/groups\/(\d+)$/)?.[1] ?? null,
          avatarUrl: rawAvatar,
        });
      } else if (rawAvatar && !existingGroup.avatarUrl) {
        existingGroup.avatarUrl = rawAvatar;
      }
    }
    return { groups: [...dedup.values()], complete: Boolean(rawResult.complete) };
  } finally {
    if (!existing && options.closeAfterRead) {
      await chrome.tabs.remove(tab.id).catch(() => {});
    }
  }
}
