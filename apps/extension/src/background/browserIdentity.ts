const FACEBOOK_URL = 'https://www.facebook.com/';

export type BrowserIdentity = {
  displayName: string;
  facebookUid: string;
  profileUrl: string;
};

// Chrome's own cookie API identifies the signed-in browser profile without
// navigating Facebook or sending a session cookie to our server.
export async function readBrowserIdentity(): Promise<BrowserIdentity> {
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
  // A tab already showing this account's own profile can supply its name.
  // Never open or navigate a tab just to obtain a cosmetic label.
  const tabs = await chrome.tabs.query({ url: 'https://www.facebook.com/*' });
  const ownTab = tabs.find((tab) => {
    try {
      const url = new URL(tab.url ?? '');
      return url.pathname === '/profile.php' && url.searchParams.get('id') === uid ||
        url.pathname === `/${uid}` || url.pathname === `/${uid}/`;
    } catch { return false; }
  });
  if (ownTab?.id) {
    try {
      const result = await chrome.scripting.executeScript({
        target: { tabId: ownTab.id },
        func: () => (document.querySelector('[role="main"] h1')?.textContent ?? '').replace(/\s+/g, ' ').trim(),
      });
      const name = result[0]?.result;
      if (typeof name === 'string' && name.length > 0 && name.length <= 500) displayName = name;
    } catch { /* The verified UID remains enough to identify this account. */ }
  }
  return { displayName, facebookUid: uid, profileUrl };
}
