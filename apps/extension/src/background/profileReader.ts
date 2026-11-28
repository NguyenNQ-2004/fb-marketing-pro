export async function readFacebookProfile(options: { active?: boolean; closeAfterRead?: boolean } = {}) {
  if (!await chrome.permissions.contains({ permissions: ['scripting'], origins: ['https://www.facebook.com/*'] }))
    throw Error('Mở extension và bấm “Cho phép đọc Facebook” trước.');
  // /me uses the current browser session; never accept an arbitrary profile URL.
  const tab = await chrome.tabs.create({ url: 'https://www.facebook.com/me', active: options.active ?? true });
  if (!tab.id) throw Error('Không mở được hồ sơ Facebook.');
  try {
    const deadline = Date.now() + 12000;
    while ((await chrome.tabs.get(tab.id)).status !== 'complete') {
      if (Date.now() > deadline) throw Error('Facebook tải quá lâu. Kiểm tra tab Facebook rồi thử lại.');
      await new Promise(resolve => setTimeout(resolve, 400));
    }
    const results = await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: 'ISOLATED', func: async () => {
      const visible = (node: Element) => node.getClientRects().length > 0 && getComputedStyle(node).visibility !== 'hidden';
      for (let attempt = 0; attempt < 20; attempt++) {
        if (location.hostname !== 'www.facebook.com' || /login|checkpoint|challenge/i.test(location.pathname) || [...document.querySelectorAll('input[type=password]')].some(visible)) throw Error('Hãy đăng nhập Facebook và xử lý xác nhận trong tab Facebook trước.');
        const url = new URL(location.href);
        const path = url.pathname.replace(/\/$/, '');
        const slug = path.match(/^\/([^/]+)$/)?.[1];
        const numericId = path === '/profile.php' ? url.searchParams.get('id') : slug && /^\d+$/.test(slug) ? slug : null;
        const validId = numericId && /^\d+$/.test(numericId) ? numericId : null;
        const validSlug = slug && !['me','profile.php','groups','home.php','watch','marketplace','friends','notifications','settings','reel','stories'].includes(slug.toLowerCase());
        const profileUrl = validId ? `https://www.facebook.com/profile.php?id=${validId}` : validSlug ? `https://www.facebook.com/${slug}` : null;
        const extractNames = (selector: string) =>
          [...new Set(
            [...document.querySelectorAll(selector)]
              .filter(visible)
              .map(n => (n.textContent ?? '').replace(/\s+/g, ' ').trim())
              .filter(n => n.length > 0 && n.length <= 500 && !/^(Facebook|Home|Trang chủ|Profiles?|Trang cá nhân|Notifications?|Thông báo)$/i.test(n))
          )];
        const primary = extractNames('[role=main] h1');
        const names = primary.length > 0 ? primary : extractNames('[role=main] [role=heading][aria-level="1"]');
        if (profileUrl && names.length === 1) return { displayName: names[0], facebookUid: validId, profileUrl };
        await new Promise(resolve => setTimeout(resolve, 500));
      }
      throw Error('Không nhận diện được hồ sơ rõ ràng từ /me. Kiểm tra trang cá nhân đang mở rồi thử lại.');
    } });
    if (!results[0]?.result) throw Error('Không đọc được hồ sơ Facebook.');
    return results[0].result;
  } finally {
    if (options.closeAfterRead) await chrome.tabs.remove(tab.id).catch(() => {});
  }
}
