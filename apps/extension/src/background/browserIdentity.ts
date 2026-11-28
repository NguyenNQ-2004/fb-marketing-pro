const FACEBOOK_URL = 'https://www.facebook.com/';

export type BrowserIdentity = {
  displayName: string;
  facebookUid: string;
  profileUrl: string;
  avatarUrl?: string | null;
};

type IdentityScanResult = {
  displayName?: string | null;
  avatarUrl?: string | null;
  blocked?: boolean;
};

function isOwnProfileUrl(rawUrl: string | undefined, uid: string): boolean {
  try {
    const url = new URL(rawUrl ?? '');
    if (url.hostname !== 'www.facebook.com') return false;
    return (
      (url.pathname === '/profile.php' && url.searchParams.get('id') === uid) ||
      url.pathname === `/${uid}` ||
      url.pathname === `/${uid}/`
    );
  } catch {
    return false;
  }
}

function isOtherProfileUrl(rawUrl: string | undefined, uid: string): boolean {
  try {
    const url = new URL(rawUrl ?? '');
    if (url.hostname !== 'www.facebook.com') return false;
    if (url.pathname === '/profile.php') {
      const targetId = url.searchParams.get('id');
      return Boolean(targetId && targetId !== uid);
    }
    return false;
  } catch {
    return false;
  }
}

function cleanName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw.replace(/\s+/g, ' ').trim();
  if (!text || text.length > 500) return null;
  if (/^(Facebook|Notifications|Thông báo|Trang chủ|Home|Menu|Trang cá nhân|Your profile|Profile)$/i.test(text)) {
    return null;
  }
  return text;
}

function cleanAvatarUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (trimmed.length < 12 || trimmed.length > 2048 || !trimmed.startsWith('https://')) return null;
  try {
    const u = new URL(trimmed);
    if (!/(scontent|fbcdn\.net)$/i.test(u.hostname) && !/(scontent|fbcdn\.net)/i.test(u.hostname)) {
      return null;
    }
    if (/rsrc\.php|emoji\.php|\/images\/emoji/i.test(u.pathname)) return null;
    return u.href;
  } catch {
    return null;
  }
}

async function readProfileFromExistingTab(tabId: number, uid: string, allowMainProfile: boolean): Promise<IdentityScanResult> {
  const result = await chrome.scripting.executeScript({
    target: { tabId },
    args: [uid, allowMainProfile],
    func: (targetUid: string, canReadMain: boolean) => {
      if (typeof document === 'undefined') return null;
      if (
        /login|checkpoint|challenge/i.test(location.pathname) ||
        [...document.querySelectorAll('input[type=password]')].some(
          (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'
        )
      ) {
        return { blocked: true };
      }

      const visible = (node: Element) =>
        node.getClientRects().length > 0 && getComputedStyle(node).visibility !== 'hidden';
      const getImgUrl = (node: Element): string => {
        if (node instanceof HTMLImageElement) return node.currentSrc || node.src || '';
        return (
          node.getAttribute('xlink:href') ||
          node.getAttribute('href') ||
          ((node as unknown as { href?: { baseVal?: string } }).href?.baseVal ?? '')
        );
      };
      const isValidFbCdn = (src: string) =>
        src.startsWith('https://') &&
        /(scontent|fbcdn\.net)/i.test(src) &&
        !/(rsrc\.php|emoji\.php|\/images\/emoji)/i.test(src);

      let displayName: string | null = null;
      let avatarUrl: string | null = null;

      if (canReadMain) {
        const heading = document.querySelector('[role="main"] h1');
        if (heading) {
          displayName = (heading.textContent ?? '').replace(/\s+/g, ' ').trim() || null;
        }
        const main = document.querySelector('[role="main"]');
        if (main) {
          const candidates = [...main.querySelectorAll('img, svg image')]
            .filter(visible)
            .map((el) => {
              const src = getImgUrl(el);
              const rect = el.getBoundingClientRect();
              return { el, src, rect };
            })
            .filter(
              ({ src, rect }) =>
                isValidFbCdn(src) &&
                rect.width >= 60 &&
                rect.height >= 60 &&
                rect.top >= -120 &&
                rect.top <= 750 &&
                Math.abs(rect.width - rect.height) <= Math.max(rect.width, rect.height) * 0.35
            )
            .sort((a, b) => {
              const aMasked = Number(Boolean(a.el.closest('svg')?.querySelector('mask')));
              const bMasked = Number(Boolean(b.el.closest('svg')?.querySelector('mask')));
              if (aMasked !== bMasked) return bMasked - aMasked;
              return b.rect.width - a.rect.width;
            });
          if (candidates[0]) avatarUrl = candidates[0].src;
        }
      }

      if (!displayName) {
        const selfLink = [...document.querySelectorAll<HTMLAnchorElement>(
          `a[href*="/profile.php?id=${targetUid}"], a[href="/me/"], a[href="/me"]`
        )]
          .filter(visible)
          .map((a) => (a.textContent ?? '').replace(/\s+/g, ' ').trim())
          .find(
            (txt) =>
              txt.length >= 2 &&
              txt.length <= 120 &&
              !/^(Trang cá nhân|Your profile|Trang chủ|Home|Menu|Facebook|Xem trang cá nhân)$/i.test(txt)
          );
        if (selfLink) displayName = selfLink;
      }

      if (!avatarUrl) {
        const banner = document.querySelector('[role="banner"]') ?? document.body;
        const accountControls = [...banner.querySelectorAll<HTMLElement>('[role="button"], a[href], button')]
          .filter((el) => {
            if (!visible(el)) return false;
            const label = (el.getAttribute('aria-label') || el.getAttribute('title') || '').trim();
            return /trang cá nhân của bạn|your profile|tài khoản|account/i.test(label);
          });
        for (const control of accountControls) {
          const media = [...control.querySelectorAll('img, svg image')]
            .filter(visible)
            .map((el) => ({ src: getImgUrl(el), rect: el.getBoundingClientRect() }))
            .find(
              ({ src, rect }) =>
                isValidFbCdn(src) &&
                rect.width >= 24 &&
                rect.height >= 24 &&
                Math.abs(rect.width - rect.height) <= Math.max(rect.width, rect.height) * 0.35
            );
          if (media) {
            avatarUrl = media.src;
            break;
          }
        }
      }

      return { displayName, avatarUrl };
    },
  });
  const raw = result[0]?.result;
  if (typeof raw === 'string') return { displayName: raw };
  if (raw && typeof raw === 'object') return raw as IdentityScanResult;
  return {};
}

// Chrome's own cookie API identifies the signed-in browser profile without
// navigating Facebook or sending a session cookie to our server.
export async function readBrowserIdentity(
  options: { openProfileIfMissing?: boolean } = {}
): Promise<BrowserIdentity> {
  const [userCookie, sessionCookie] = await Promise.all([
    chrome.cookies.get({ url: FACEBOOK_URL, name: 'c_user' }),
    chrome.cookies.get({ url: FACEBOOK_URL, name: 'xs' }),
  ]);
  const uid = userCookie?.value;
  if (!uid || !/^\d{1,30}$/.test(uid) || !sessionCookie?.value) {
    throw Error('Chưa thấy phiên Facebook đang đăng nhập trong Chrome này. Hãy đăng nhập Facebook rồi thử lại.');
  }

  const profileUrl = `https://www.facebook.com/profile.php?id=${uid}`;
  let displayName = `Facebook #${uid}`;
  let avatarUrl: string | null = null;

  const tabs = await chrome.tabs.query({ url: 'https://www.facebook.com/*' });
  const ownTab = tabs.find((tab) => isOwnProfileUrl(tab.url, uid));
  const otherTabs = tabs.filter(
    (tab) => tab.id && tab.id !== ownTab?.id && !isOtherProfileUrl(tab.url, uid)
  );

  if (ownTab?.id) {
    try {
      const scan = await readProfileFromExistingTab(ownTab.id, uid, true);
      const validName = cleanName(scan.displayName);
      if (validName) displayName = validName;
      avatarUrl = cleanAvatarUrl(scan.avatarUrl) ?? avatarUrl;
    } catch { /* The verified UID remains enough to identify this account. */ }
  }

  for (const tab of otherTabs) {
    if (!displayName.startsWith('Facebook #') && avatarUrl) break;
    if (!tab.id) continue;
    try {
      const scan = await readProfileFromExistingTab(tab.id, uid, false);
      if (displayName.startsWith('Facebook #')) {
        const validName = cleanName(scan.displayName);
        if (validName) displayName = validName;
      }
      if (!avatarUrl) {
        avatarUrl = cleanAvatarUrl(scan.avatarUrl);
      }
    } catch { /* Ignore closed or navigating background tab. */ }
  }

  if (
    options.openProfileIfMissing &&
    (displayName.startsWith('Facebook #') || !avatarUrl) &&
    (await chrome.permissions?.contains?.({
      permissions: ['scripting'],
      origins: ['https://www.facebook.com/*'],
    }))
  ) {
    let tempTabId: number | undefined;
    try {
      const created = await chrome.tabs.create({ url: profileUrl, active: false });
      tempTabId = created.id;
      if (tempTabId) {
        const deadline = Date.now() + 25000;
        while ((await chrome.tabs.get(tempTabId)).status !== 'complete') {
          if (Date.now() > deadline) break;
          await new Promise((resolve) => setTimeout(resolve, 400));
        }
        for (let attempt = 0; attempt < 12; attempt++) {
          const scan = await readProfileFromExistingTab(tempTabId, uid, true);
          if (scan.blocked) break;
          const validName = cleanName(scan.displayName);
          const validAvatar = cleanAvatarUrl(scan.avatarUrl);
          if (validName && displayName.startsWith('Facebook #')) displayName = validName;
          if (validAvatar && !avatarUrl) avatarUrl = validAvatar;
          if (!displayName.startsWith('Facebook #') && avatarUrl) break;
          await new Promise((resolve) => setTimeout(resolve, 500));
        }
      }
    } catch {
      /* Keep verified UID fallback if profile tab cannot be inspected. */
    } finally {
      if (tempTabId) await chrome.tabs.remove(tempTabId).catch(() => {});
    }
  }

  return avatarUrl
    ? { displayName, facebookUid: uid, profileUrl, avatarUrl }
    : { displayName, facebookUid: uid, profileUrl };
}
