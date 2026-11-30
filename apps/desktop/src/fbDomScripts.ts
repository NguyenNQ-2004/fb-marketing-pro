export interface IdentityPageResult {
  displayName: string;
  facebookUid: string | null;
  profileUrl: string;
  avatarUrl: string | null;
}

export interface GroupReadItem {
  groupName: string;
  groupUrl: string;
  groupUid: string | null;
  avatarUrl: string | null;
}

export interface SerializedMediaInput {
  name: string;
  mime: string;
  base64: string;
}

export interface ComposerRunArgs {
  expectedPath: string;
  text: string;
  antiSpam: boolean;
  media: SerializedMediaInput[];
}

export async function readFacebookIdentityInPage(expectedUid?: string): Promise<IdentityPageResult | null> {
  if (/\/(login|checkpoint|challenge)(\/|\.|$)/i.test(location.pathname)) return null;
  const PLACEHOLDER_NAMES = new Set([
    'facebook',
    'facebook lite',
    'log in',
    'đăng nhập',
    'sign up',
    'đăng ký',
    'tất cả',
    'all',
    'trang cá nhân',
    'your profile',
    'profile',
    'notifications',
    'thông báo',
    'trang chủ',
    'home',
    'menu',
    'nhóm',
    'groups',
    'bạn bè',
    'friends',
    'ảnh',
    'photos',
    'video',
    'videos',
    'bài viết',
    'posts',
    'giới thiệu',
    'about',
    'bảng feed',
    'feeds',
    'watch',
    'marketplace',
    'gaming',
    'reels',
    'saved',
    'đã lưu',
  ]);

  const isPlaceholder = (name: string) => {
    const trimmed = name.trim();
    const lower = trimmed.toLowerCase();
    return (
      !trimmed ||
      trimmed.length < 2 ||
      /^facebook #\d+$/i.test(trimmed) ||
      /^\d[\d.,]*\s*(người bạn|bạn chung|friends?|mutual friends?|người theo dõi|followers?)/i.test(trimmed) ||
      PLACEHOLDER_NAMES.has(lower)
    );
  };

  let uid: string | null = expectedUid ?? null;
  if (location.pathname === '/profile.php') {
    const idParam = new URLSearchParams(location.search).get('id');
    if (idParam && /^\d+$/.test(idParam)) {
      if (expectedUid && idParam !== expectedUid) return null;
      uid = idParam;
    }
  }

  if (!uid) {
    const html = document.documentElement.innerHTML;
    const match =
      html.match(/"USER_ID":"(\d+)"/) ??
      html.match(/"ACCOUNT_ID":"(\d+)"/) ??
      html.match(/"actorID":"(\d+)"/);
    if (match?.[1] && match[1] !== '0') uid = match[1];
  }

  let displayName = '';
  const isProfilePage = location.pathname === '/profile.php' ||
    (uid && new RegExp(`^/${uid}/?$`).test(location.pathname)) ||
    (/^\/[^/]+\/?$/.test(location.pathname) && !/^\/(groups|friends|watch|reels|reel|marketplace|notifications|settings|home)\/?$/i.test(location.pathname));
  // Facebook's newer profile layout renders the name as a button. Self links
  // on the home page and profile posts still identify it by the exact UID.
  if (uid) {
    for (const link of document.querySelectorAll<HTMLAnchorElement>('a[href]')) {
      const url = new URL(link.href, location.origin);
      if (url.hostname !== 'www.facebook.com' || url.searchParams.has('sk')) continue;
      if (!((url.pathname === '/profile.php' && url.searchParams.get('id') === uid) ||
        url.pathname === `/${uid}` || /^\/me\/?$/.test(url.pathname))) continue;
      const name = (link.innerText || link.getAttribute('aria-label') || '')
        .replace(/'s Timeline$/i, '').replace(/^Dòng thời gian của\s+/i, '')
        .replace(/\s+/g, ' ').trim();
      if (!isPlaceholder(name) && name.length <= 120) { displayName = name; break; }
    }
  }
  const h1 = [...document.querySelectorAll<HTMLElement>('[role=main] h1')]
    .map((e) => (e.innerText ?? '').replace(/\s+/g, ' ').trim())
    .find((t) => !isPlaceholder(t));
  if (!displayName && isProfilePage && h1) displayName = h1;

  if (!displayName && isProfilePage && document.title) {
    const cleanedTitle = document.title
      .replace(/^\(\d+\+?\)\s*/, '')
      .replace(/\s*[-|–]\s*Facebook$/i, '')
      .trim();
    if (!isPlaceholder(cleanedTitle)) displayName = cleanedTitle;
  }

  if (!displayName && uid) displayName = `Facebook #${uid}`;
  if (!displayName) return null;

  let avatarUrl: string | null = null;
  const profileControls = [...document.querySelectorAll('[role=button], button')].filter(el =>
    /account, your profile|tài khoản.*trang cá nhân/i.test(el.getAttribute('aria-label') ?? '') ||
    (isProfilePage && /profile picture actions|thao tác.*ảnh đại diện|hành động.*ảnh đại diện/i.test(el.getAttribute('aria-label') ?? ''))
  );
  for (const control of profileControls) {
    const image = control.querySelector('image, img');
    const src = image?.getAttribute('xlink:href') || image?.getAttribute('href') || image?.getAttribute('src');
    if (src?.startsWith('https://') && /scontent|fbcdn/i.test(src)) { avatarUrl = src; break; }
  }
  const imgs = [...document.querySelectorAll('[role=main] image, [role=main] img')]
    .filter((el) => {
      const rect = el.getBoundingClientRect();
      return rect.width >= 60 && rect.height >= 60 && rect.top >= -120 && rect.top <= 750 &&
        Math.abs(rect.width - rect.height) <= Math.max(rect.width, rect.height) * 0.35;
    })
    .sort((a, b) => {
      const masked = (el: Element) => Number(Boolean(el.closest('svg')?.querySelector('mask')));
      return masked(b) - masked(a) || b.getBoundingClientRect().width - a.getBoundingClientRect().width;
    });
  for (const el of imgs) {
    if (!isProfilePage) break;
    if (avatarUrl) break;
    const src = el.getAttribute('xlink:href') || el.getAttribute('href') || (el as HTMLImageElement).currentSrc || (el as HTMLImageElement).src;
    if (src && src.startsWith('https://') && /scontent|fbcdn/i.test(src)) {
      avatarUrl = src;
      break;
    }
  }

  const profileUrl = uid
    ? `https://www.facebook.com/profile.php?id=${uid}`
    : location.href.split('#')[0];

  return { displayName, facebookUid: uid, profileUrl, avatarUrl };
}

export async function readFacebookGroupsInPage(): Promise<{ groups: GroupReadItem[]; complete: boolean }> {
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  let stableRounds = 0;
  const seen = new Map<string, GroupReadItem>();
  const collect = () => {
  const links = [...document.querySelectorAll<HTMLAnchorElement>('a[href*="/groups/"]')];
  for (const a of links) {
    const m = a.href.match(/^https:\/\/(?:www|m|web)\.facebook\.com\/groups\/([^/?#]+)/i);
    if (!m) continue;
    const slug = m[1];
    if (['feed', 'discover', 'joins', 'create', 'notifications', 'categories', 'search', 'you', 'yourgroups', 'admin', 'pending'].includes(slug.toLowerCase())) {
      continue;
    }
    const groupUrl = `https://www.facebook.com/groups/${slug}`;
    const card = a.closest('[role=listitem], [role=article], div');
    const rawName = (a.innerText || a.getAttribute('aria-label') || a.querySelector('img')?.getAttribute('alt') || '').trim();
    if (!rawName || /^(Xem nhóm|View group|Truy cập nhóm|Visit group|Nhóm|Groups)$/i.test(rawName)) {
      continue;
    }
    const nameLine = rawName.split(/\n/)[0].replace(/\s+/g, ' ').trim();
    if (nameLine.length < 2 || nameLine.length > 250) continue;

    let avatarUrl: string | null = null;
    const img = card?.querySelector('img, image') as (HTMLImageElement | SVGImageElement | null);
    if (img) {
      const src =
        img.getAttribute('xlink:href') ||
        img.getAttribute('href') ||
        ('currentSrc' in img ? img.currentSrc : '') ||
        ('src' in img ? img.src : '');
      if (src && src.startsWith('https://')) avatarUrl = src;
    }

    if (!seen.has(groupUrl.toLowerCase())) {
      seen.set(groupUrl.toLowerCase(), {
        groupName: nameLine,
        groupUrl,
        groupUid: /^\d+$/.test(slug) ? slug : null,
        avatarUrl,
      });
    }
  }
  };

  // Keep rows as they appear: Facebook may remove earlier cards while scrolling.
  collect();
  const main = document.querySelector('[role="main"]') ?? document.body;
  const scrollRoot = [...main.querySelectorAll<HTMLElement>('*'), main as HTMLElement]
    .filter((el) => /auto|scroll/.test(getComputedStyle(el).overflowY) && el.clientHeight > 100 && el.scrollHeight > el.clientHeight)
    .sort((a, b) => b.clientHeight - a.clientHeight)[0] ?? document.scrollingElement ?? document.documentElement;
  for (let i = 0; i < 80 && seen.size < 2000; i++) {
    const beforeCount = seen.size;
    const beforeTop = scrollRoot.scrollTop;
    const beforeHeight = scrollRoot.scrollHeight;
    scrollRoot.scrollTop += Math.max(400, scrollRoot.clientHeight * 0.8);
    await sleep(650);
    collect();
    const atBottom = scrollRoot.scrollTop + scrollRoot.clientHeight >= scrollRoot.scrollHeight - 5;
    if (atBottom && seen.size === beforeCount && scrollRoot.scrollHeight === beforeHeight && scrollRoot.scrollTop === beforeTop) {
      stableRounds++;
      if (stableRounds >= 4) break;
    } else {
      stableRounds = 0;
    }
  }

  return { groups: [...seen.values()].slice(0, 2000), complete: seen.size > 0 && stableRounds >= 4 };
}

export async function runFacebookGroupPostInPage(args: ComposerRunArgs): Promise<{
  submitted: boolean;
  settled: boolean;
  keepTabOpen: boolean;
}> {
  const visible = (e: Element) =>
    e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  const normalize = (text: string) =>
    text
      .replace(/\u00a0/g, ' ')
      .replace(/\r\n?/g, '\n')
      .replace(/\u200b/g, '')
      .split(/\n+/)
      .map((line) => line.replace(/[ \t]+/g, ' ').trim())
      .filter(Boolean)
      .join('\n');

  const readEditorText = (el: HTMLElement): string => {
    const walk = (node: Node): string => {
      if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? '';
      if (!(node instanceof HTMLElement)) return '';
      if (node.tagName === 'BR') return '\n';
      if (node.tagName === 'IMG') return node.getAttribute('alt') ?? '';
      let out = '';
      for (const child of node.childNodes) out += walk(child);
      if (/^(P|DIV|LI|BLOCKQUOTE|H[1-6])$/.test(node.tagName) && !out.endsWith('\n')) {
        out += '\n';
      }
      return out;
    };
    return walk(el);
  };

  const editorMatches = (el: HTMLElement, expected: string) => {
    const target = normalize(expected);
    return normalize(el.innerText) === target || normalize(readEditorText(el)) === target;
  };

  const focusEnd = (el: HTMLElement) => {
    el.focus();
    const sel = window.getSelection();
    if (sel) {
      const range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
      sel.removeAllRanges();
      sel.addRange(range);
    }
  };

  const insertFormattedText = async (input: HTMLElement, text: string) => {
    const canonical = text.replace(/\r\n?/g, '\n');
    focusEnd(input);
    try {
      const dt = new DataTransfer();
      dt.setData('text/plain', canonical);
      input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
      await sleep(160);
      if (editorMatches(input, canonical)) return true;
    } catch {}

    input.focus();
    document.execCommand('selectAll');
    document.execCommand('delete');
    await sleep(60);
    focusEnd(input);
    const lines = canonical.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (i > 0) {
        document.execCommand('insertParagraph');
        await sleep(25);
      }
      if (lines[i]) {
        document.execCommand('insertText', false, lines[i]);
        await sleep(15);
      }
    }
    await sleep(100);
    return editorMatches(input, canonical);
  };

  const AUTH_NOTICE_PATTERN =
    /checkpoint|challenge|captcha|login|xác minh danh tính|xác nhận tài khoản|nhập mã bảo mật|phê duyệt đăng nhập|confirm your identity|security check|verify your account|session expired|phiên đã hết hạn/i;
  const RESTRICTION_NOTICE_PATTERN =
    /\bspam\b|temporarily blocked|you'?re blocked|account restricted|has been locked|account.*disabled|account.*suspended|going too fast|misusing this feature|limit how often|restrict(ed)? from posting|cannot post right now|can'?t post right now|feature.*unavailable|goes against.*community standards|violates.*community standards|try again later|tạm thời bị chặn|bị chặn tạm thời|chặn sử dụng tính năng|tính năng.*tạm thời bị chặn|tính năng hiện không khả dụng|tài khoản.*bị hạn chế|tài khoản.*bị khóa|đã bị khóa|bị vô hiệu hóa|tạm khóa|bị hạn chế|hạn chế đăng|hạn chế tính năng|hạn chế tần suất|quá nhanh|thao tác quá nhanh|đăng quá nhiều|lạm dụng|tiêu chuẩn cộng đồng|vi phạm tiêu chuẩn|bị gắn cờ|không thể đăng bài.*lúc này|bạn không thể đăng.*nhóm|tạm ngừng đăng|thử lại sau/i;
  const UPLOAD_ERROR_PATTERN =
    /(không thể tải file của bạn lên|không thể tải tệp của bạn lên|tệp không được hỗ trợ|file couldn't be uploaded|couldn't upload|cannot upload|unable to upload|unsupported file|file is too large|vượt quá kích thước)/i;
  const NON_POSTABLE_GROUP_PATTERN =
    /(nội dung này hiện không hiển thị|this content isn't available|trang này hiện không hiển thị|bạn đã bị chặn khỏi nhóm|nhóm tạm dừng|group paused|chỉ quản trị viên mới có thể đăng|only admins can post)/i;

  let activeDialog: HTMLElement | null = null;
  let submitted = false;

  const readSystemNoticeTexts = (): string[] => {
    const alertTexts = [...document.querySelectorAll('[role=alert],[role=status]')]
      .filter((el) => visible(el) && !el.closest('[role=article]') && !el.closest('[contenteditable=true]'))
      .map((e) => (e.textContent ?? '').replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    const modalTexts = [...document.querySelectorAll<HTMLElement>('[role=dialog]')]
      .filter(
        (dlg) =>
          visible(dlg) &&
          dlg !== activeDialog &&
          !dlg.querySelector('[role=article]') &&
          !dlg.querySelector('[contenteditable=true][role=textbox]')
      )
      .map((dlg) => (dlg.textContent ?? '').replace(/\s+/g, ' ').trim())
      .filter((txt) => txt.length > 0 && txt.length <= 1500);
    return [...new Set([...alertTexts, ...modalTexts])];
  };

  const guard = () => {
    if ((window as any).__fbPostProCancelled) throw Error(submitted ? 'SUBMISSION_SENT:Đã bấm Đăng trước khi dừng. Hãy kiểm tra Facebook.' : 'CANCELLED');
    if (
      /checkpoint|challenge|captcha|login|locked/i.test(location.pathname) ||
      [...document.querySelectorAll('input[type=password],iframe[src*="captcha"]')].some(visible)
    ) {
      throw Error('AUTH_REQUIRED:Facebook yêu cầu đăng nhập hoặc xác nhận bảo mật.');
    }
    const normalizedPath = location.pathname.replace(/\/$/, '');
    if (
      location.origin !== 'https://www.facebook.com' ||
      (submitted ? !normalizedPath.startsWith(args.expectedPath) : normalizedPath !== args.expectedPath)
    ) {
      throw Error('DOM_CHANGED:Trang nhóm Facebook đã chuyển hướng ngoài dự kiến.');
    }
    const notices = readSystemNoticeTexts();
    const restHit = notices.find((t) => RESTRICTION_NOTICE_PATTERN.test(t));
    if (restHit) throw Error(`RESTRICTION:${restHit.slice(0, 300)}`);
    const authHit = notices.find((t) => AUTH_NOTICE_PATTERN.test(t));
    if (authHit) throw Error(`AUTH_REQUIRED:${authHit.slice(0, 300)}`);
  };

  const wait = <T>(find: () => T | null, ms = 20000, timeoutMsg = 'DOM_CHANGED:Hết thời gian chờ giao diện Facebook.'): Promise<T> =>
    new Promise((resolve, reject) => {
      let done = false;
      const end = (error?: unknown, value?: T) => {
        if (done) return;
        done = true;
        observer.disconnect();
        clearTimeout(timer);
        clearInterval(interval);
        error ? reject(error) : resolve(value!);
      };
      const check = () => {
        try {
          guard();
          const found = find();
          if (found) end(undefined, found);
        } catch (err) {
          end(err);
        }
      };
      const observer = new MutationObserver(check);
      const timer = setTimeout(() => end(Error(timeoutMsg)), ms);
      const interval = setInterval(check, 500);
      observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
      check();
    });

  const buttons = (root: Element, pattern: RegExp) => {
    const matched = [...root.querySelectorAll<HTMLElement>('[role=button],button')].filter((e) => {
      if (!visible(e)) return false;
      const label = (e.getAttribute('aria-label') || e.innerText || '').replace(/\s+/g, ' ').trim();
      return pattern.test(label);
    });
    return matched.filter((el, _, arr) => !arr.some((other) => other !== el && el.contains(other)));
  };

  const postButton = () => {
    const editorEl = [...activeDialog!.querySelectorAll<HTMLElement>('[contenteditable=true][role=textbox]')].find(visible);
    const submitRegex = /^(Post|Đăng|Đăng bài|Submit|Gửi)$/i;
    const found = buttons(activeDialog!, submitRegex).filter(
      (e) =>
        (!editorEl || !editorEl.contains(e)) &&
        e.getAttribute('aria-disabled') !== 'true' &&
        !(e instanceof HTMLButtonElement && e.disabled) &&
        getComputedStyle(e).pointerEvents !== 'none' &&
        getComputedStyle(e).cursor !== 'not-allowed'
    );
    return found.length ? found[found.length - 1] : null;
  };

  guard();
  if (args.antiSpam) {
    try {
      window.scrollBy({ top: 100 + Math.floor(Math.random() * 200), behavior: 'smooth' });
    } catch {}
    await sleep(900 + Math.floor(Math.random() * 1300));
    guard();
  }

  const composerPattern =
    /^(Write something|Create a public post|Create post|Write post|Share something|Start a discussion|Viết gì đó|Hãy viết gì đó|Bạn viết gì đi|Viết bài|Tạo bài viết công khai|Tạo bài viết|Chia sẻ điều gì đó|Bắt đầu thảo luận|What's on your mind|Bạn đang nghĩ gì)([.\s…?].*)?$/i;

  const trigger = await wait(() => {
    const root = document.querySelector('[role=main]') ?? document.body;
    const found = buttons(root, composerPattern);
    if (found.length > 0) return found[0];
    const mainText = (root.textContent ?? '').replace(/\s+/g, ' ');
    if (NON_POSTABLE_GROUP_PATTERN.test(mainText)) {
      throw Error('COMPOSER_UNAVAILABLE:Nhóm này không hỗ trợ đăng bài hoặc nội dung không khả dụng.');
    }
    if (buttons(root, /^(Tham gia nhóm|Join group)$/i).length > 0) {
      throw Error('COMPOSER_UNAVAILABLE:Bạn chưa tham gia nhóm Facebook này.');
    }
    return null;
  }, 12000, 'COMPOSER_UNAVAILABLE:Nhóm này không hiển thị khung tạo bài (có thể chưa tham gia hoặc bị hạn chế đăng).');

  trigger.scrollIntoView({ block: 'center' });
  trigger.click();

  const dialog = await wait(() => {
    const found = [...document.querySelectorAll<HTMLElement>('[role=dialog]')].filter(
      (e) => visible(e) && e.querySelector('[contenteditable=true][role=textbox]')
    );
    return found.length === 1 ? found[0] : null;
  }, 20000, 'COMPOSER_UNAVAILABLE:Không mở được hộp thoại soạn bài viết.');
  activeDialog = dialog;

  await sleep(250);
  const editors = [...dialog.querySelectorAll<HTMLElement>('[contenteditable=true][role=textbox]')].filter(visible);
  if (editors.length !== 1) throw Error('COMPOSER_UNAVAILABLE:Không tìm thấy ô nhập nội dung bài viết.');
  const editorEl = editors[0];
  if (args.text && !(await insertFormattedText(editorEl, args.text))) {
    throw Error('CONTENT_MISMATCH:Nội dung trong khung soạn bài không khớp với bài gốc.');
  }

  if (args.media.length > 0) {
    const filesToAttach: File[] = [];
    for (const item of args.media) {
      const bin = atob(item.base64);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      const rawBlob = new Blob([arr], { type: item.mime });
      const tag = Math.random().toString(36).slice(2, 8);
      const cleanExt = item.name.match(/\.[a-z0-9]{2,5}$/i)?.[0]?.toLowerCase() || '.jpg';
      const shortName = item.name.length > 44 ? `photo_${tag}${cleanExt}` : item.name;
      const isWebp = item.mime === 'image/webp' || /\.webp$/i.test(item.name);
      const isMorphable =
        isWebp ||
        (args.antiSpam && (item.mime === 'image/jpeg' || item.mime === 'image/png' || /\.(jpe?g|png)$/i.test(item.name)));
      if (!isMorphable) {
        filesToAttach.push(new File([rawBlob], shortName, { type: item.mime }));
        continue;
      }
      let pushed = false;
      try {
        const bitmap = await createImageBitmap(rawBlob);
        const trimL = args.antiSpam && bitmap.width >= 100 ? Math.floor(Math.random() * 2) : 0;
        const trimR = args.antiSpam && bitmap.width >= 100 ? Math.floor(Math.random() * 2) : 0;
        const trimT = args.antiSpam && bitmap.height >= 100 ? Math.floor(Math.random() * 2) : 0;
        const trimB = args.antiSpam && bitmap.height >= 100 ? Math.floor(Math.random() * 2) : 0;
        const srcW = Math.max(1, bitmap.width - trimL - trimR);
        const srcH = Math.max(1, bitmap.height - trimT - trimB);
        const canvas = document.createElement('canvas');
        canvas.width = srcW;
        canvas.height = srcH;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, srcW, srcH);
          ctx.drawImage(bitmap, trimL, trimT, srcW, srcH, 0, 0, srcW, srcH);
          bitmap.close();
          if (args.antiSpam) {
            ctx.fillStyle = Math.random() > 0.5 ? 'rgba(255,255,255,0.02)' : 'rgba(0,0,0,0.02)';
            ctx.fillRect(Math.floor(Math.random() * Math.min(8, srcW)), Math.floor(Math.random() * Math.min(8, srcH)), 1, 1);
          }
          const q = args.antiSpam ? 0.86 + Math.random() * 0.08 : 0.9;
          const jpegBlob = await new Promise<Blob | null>((resolve) => canvas.toBlob((b) => resolve(b), 'image/jpeg', q));
          if (jpegBlob && jpegBlob.size > 0) {
            filesToAttach.push(new File([jpegBlob], `photo_${tag}.jpg`, { type: 'image/jpeg' }));
            pushed = true;
          }
        } else {
          bitmap.close();
        }
      } catch {}
      if (!pushed) filesToAttach.push(new File([rawBlob], shortName, { type: item.mime }));
    }

    const initialInputs = new Set(document.querySelectorAll<HTMLInputElement>('input[type=file]'));
    let photoClicked = false;
    const findInput = () => {
      const all = [...document.querySelectorAll<HTMLInputElement>('input[type=file]')];
      const dialogScoped = all.filter((e) => activeDialog!.contains(e));
      const multi = dialogScoped.find((e) => e.multiple);
      if (multi) return multi;
      if (dialogScoped.length > 0 && filesToAttach.length === 1) return dialogScoped[0];
      if (photoClicked) {
        const newlyMounted = all.filter((e) => !initialInputs.has(e));
        return newlyMounted.find((e) => e.multiple) ?? (filesToAttach.length === 1 ? newlyMounted[0] ?? null : null);
      }
      return null;
    };

    const countRemoveBtns = () =>
      buttons(
        activeDialog!,
        /^(Remove(\s+(photo|video|attachment|media|file))?|Edit(\s+all)?|Xóa(\s+(ảnh|video|tệp))?|Gỡ(\s+(bỏ|ảnh|video|tệp))?|Chỉnh sửa(\s+tất cả)?)(\s|$)/i
      ).length;

    const hasDropzoneText = /thêm ảnh\/video|add photos\/videos|kéo và thả|drag and drop/i.test(dialog.textContent ?? '');
    if (!findInput() || (!hasDropzoneText && countRemoveBtns() === 0)) {
      const photoRegex = /^(?:thêm\s+)?(?:photo|ảnh|hình ảnh|video)(?:\s*(?:\/|hoặc|và|and)\s*(?:video|ảnh))?(?:\s+vào\s+bài\s+viết)?$/i;
      const photoBtn = buttons(dialog, photoRegex)[0] ?? null;
      if (photoBtn) {
        photoClicked = true;
        photoBtn.click();
        await sleep(350);
      }
    }

    const fileInput = await wait(findInput, 20000, 'MEDIA_FAILED:Không tìm thấy ô chọn tệp ảnh/video.');
    const existingMedia = new Set(
      [...dialog.querySelectorAll<HTMLImageElement | HTMLVideoElement>('img,video')]
        .map((n) => n.currentSrc || n.src)
        .filter(Boolean)
    );
    const dt = new DataTransfer();
    for (const f of filesToAttach) dt.items.add(f);
    fileInput.files = dt.files;
    fileInput.dispatchEvent(new Event('change', { bubbles: true }));
    await sleep(800);

    let dropTried = false;
    const attachStartedAt = Date.now();
    const attachDone = () => {
      const inlineErr = [...activeDialog!.querySelectorAll<HTMLElement>('[role=alert],[role=status],span,div')]
        .filter((e) => visible(e) && !e.closest('[contenteditable=true]'))
        .map((e) => (e.textContent ?? '').replace(/\s+/g, ' ').trim())
        .filter((t) => t.length > 0 && t.length <= 900)
        .find((t) => UPLOAD_ERROR_PATTERN.test(t));
      if (inlineErr) throw Error(`MEDIA_FAILED:${inlineErr.slice(0, 260)}`);
      const sysErr = readSystemNoticeTexts().find((t) => UPLOAD_ERROR_PATTERN.test(t));
      if (sysErr) throw Error(`MEDIA_FAILED:${sysErr.slice(0, 260)}`);

      const busy = [...activeDialog!.querySelectorAll('[role=progressbar],[aria-busy=true]')].some(visible);
      const removeBtns = countRemoveBtns();
      const previews = [...activeDialog!.querySelectorAll<HTMLImageElement | HTMLVideoElement>('img,video')].filter((node) => {
        if (!visible(node)) return false;
        const src = node.currentSrc || node.src || '';
        if (!src || existingMedia.has(src)) return false;
        if (node instanceof HTMLVideoElement) return true;
        if ((src.startsWith('blob:') || src.startsWith('data:')) && node.naturalWidth > 0) return true;
        return node.naturalWidth >= 80 && node.naturalHeight >= 80;
      }).length;

      if (!busy && !removeBtns && !previews && !dropTried && Date.now() - attachStartedAt >= 8000) {
        dropTried = true;
        try {
          const targetEl =
            [...activeDialog!.querySelectorAll<HTMLElement>('[contenteditable=true][role=textbox]')].find(visible) ??
            activeDialog!;
          targetEl.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
        } catch {}
      }
      const allAttached =
        previews >= filesToAttach.length ||
        removeBtns >= filesToAttach.length ||
        (filesToAttach.length === 1 && removeBtns >= 1) ||
        (removeBtns >= 1 && previews >= 1 && Date.now() - attachStartedAt >= 4000);
      return !busy && allAttached && postButton() ? true : null;
    };

    await wait(attachDone, 65000, 'MEDIA_FAILED:Tải ảnh/video lên hộp soạn bài Facebook thất bại hoặc quá thời gian.');
    await sleep(1000);
    await wait(attachDone, 20000, 'MEDIA_FAILED:Ảnh/video vẫn đang tải dở lên Facebook.');
  }

  const button = postButton();
  if (!button) throw Error('DOM_CHANGED:Nút Đăng chưa khả dụng hoặc không xác định.');
  if (args.antiSpam) {
    await sleep(900 + Math.floor(Math.random() * 900));
    guard();
  }

  guard();
  submitted = true;
  (window as any).__fbPostProSubmitted = true;
  const baselineAlerts = new Set(
    [...document.querySelectorAll('[role=alert],[role=status]')]
      .filter(visible)
      .map((e) => (e.textContent ?? '').replace(/\s+/g, ' ').trim())
      .filter(Boolean)
  );
  const submitStartedAt = Date.now();
  button.scrollIntoView({ block: 'center' });
  button.focus();
  button.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
  button.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
  button.click();

  await wait(() => {
    if (!activeDialog!.isConnected || !visible(activeDialog!)) return true;
    const dlgNotices = [...activeDialog!.querySelectorAll('[role=alert]')]
      .filter(visible)
      .map((e) => (e.textContent ?? '').replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    const restHit = dlgNotices.find((t) => RESTRICTION_NOTICE_PATTERN.test(t));
    if (restHit) throw Error(`RESTRICTION:${restHit.slice(0, 280)}`);
    const errHit = dlgNotices.find((t) =>
      /không thể đăng|đã xảy ra lỗi|không thành công|couldn't post|could not post|failed to post|something went wrong|you can't post/i.test(
        t
      )
    );
    if (errHit) throw Error(`SUBMISSION_SENT:${errHit.slice(0, 280)}`);
    return null;
  }, 60000, 'SUBMISSION_SENT:Facebook chưa đóng khung soạn bài sau khi bấm Đăng.');

  const dialogClosedAt = Date.now();
  const maxSettleDeadline = dialogClosedAt + 30000;
  let keepTabOpen = false;
  while (Date.now() < maxSettleDeadline) {
    guard();
    const notices = readSystemNoticeTexts().filter((t) => !baselineAlerts.has(t));
    const restHit = notices.find((t) => RESTRICTION_NOTICE_PATTERN.test(t));
    if (restHit) throw Error(`RESTRICTION:${restHit.slice(0, 300)}`);
    const authHit = notices.find((t) => AUTH_NOTICE_PATTERN.test(t));
    if (authHit) throw Error(`AUTH_REQUIRED:${authHit.slice(0, 300)}`);
    const failHit = notices.find((t) =>
      /không thể đăng|đã xảy ra lỗi|không thành công|couldn't post|could not post|failed to post|something went wrong|you can't post/i.test(t)
    );
    if (failHit) throw Error(`SUBMISSION_SENT:${failHit.slice(0, 300)}`);

    const busy =
      [...document.querySelectorAll('[role=progressbar],[aria-busy=true]')].some((e) => visible(e) && !e.closest('[role=article]')) ||
      notices.some((t) => /đang đăng|đang tải lên|đang gửi|posting|uploading|publishing|sending/i.test(t));

    if (!busy && Date.now() - submitStartedAt >= 6000 && Date.now() - dialogClosedAt >= 4000) {
      break;
    }
    await sleep(400);
  }

  return { submitted: true, settled: !keepTabOpen, keepTabOpen };
}
