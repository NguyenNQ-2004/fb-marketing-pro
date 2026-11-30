// Bundled as a standalone script for Chrome's ISOLATED world. No page tokens,
// private endpoints, cookies, keyboard simulation or protection bypasses.
(() => {
  const global = globalThis as typeof globalThis & { fbPostProComposer?: boolean };
  if (global.fbPostProComposer) return;
  global.fbPostProComposer = true;

  type Run = {
    token: string;
    path: string;
    text: string;
    antiSpam: boolean;
    dialog: HTMLElement | null;
    submitted: boolean;
    cancelled: boolean;
    files: File[];
    chunks: Uint8Array[];
    chunkBytes: number;
    expectedChunks: number;
    extraPhotoLabels: string[];
    extraSubmitLabels: string[];
    extraUploadErrors: string[];
    extraNonPostable: string[];
  };
  let run: Run | null = null;

  const visible = (e: Element) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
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

  const clearEditor = async (el: HTMLElement) => {
    el.focus();
    document.execCommand('selectAll');
    document.execCommand('delete');
    await sleep(60);
  };

  // Facebook's Lexical editor treats a plain-text ClipboardEvent('paste') cleanly as
  // multi-paragraph input preserving all newlines, blank lines and emojis. Fall back to
  // async line-by-line commands with yields when synthetic paste isn't accepted.
  const insertFormattedText = async (input: HTMLElement, text: string) => {
    const canonical = text.replace(/\r\n?/g, '\n');

    // Tier 1: Synthetic paste event (native Lexical PASTE_COMMAND path)
    focusEnd(input);
    try {
      const dt = new DataTransfer();
      dt.setData('text/plain', canonical);
      const pasteEvent = new ClipboardEvent('paste', {
        clipboardData: dt,
        bubbles: true,
        cancelable: true,
      });
      input.dispatchEvent(pasteEvent);
      await sleep(150);
      if (editorMatches(input, canonical)) return true;
    } catch {
      // Fallback below
    }

    // Tier 2: beforeinput insertFromPaste with DataTransfer
    await clearEditor(input);
    focusEnd(input);
    try {
      const dt = new DataTransfer();
      dt.setData('text/plain', canonical);
      input.dispatchEvent(
        new InputEvent('beforeinput', {
          inputType: 'insertFromPaste',
          dataTransfer: dt,
          bubbles: true,
          cancelable: true,
        })
      );
      await sleep(150);
      if (editorMatches(input, canonical)) return true;
    } catch {
      // Fallback below
    }

    // Tier 3: Async line-by-line insertion yielding between breaks so Lexical commits paragraphs
    const lines = canonical.split('\n');
    const nonEmptyLines = lines.filter((l) => l.trim().length > 0).length;
    for (const breakCmd of ['insertParagraph', 'insertLineBreak'] as const) {
      await clearEditor(input);
      focusEnd(input);
      let ok = true;
      for (let i = 0; i < lines.length; i++) {
        if (i > 0) {
          if (!document.execCommand(breakCmd)) {
            ok = false;
            break;
          }
          await sleep(25);
        }
        if (lines[i]) {
          if (!document.execCommand('insertText', false, lines[i])) {
            ok = false;
            break;
          }
          await sleep(15);
        }
        // Fast-fail if Lexical collapsed newlines after the first break on a multi-line post
        if (i === 1 && nonEmptyLines >= 2 && lines[0].trim() && lines[1].trim() && !input.innerText.includes('\n')) {
          ok = false;
          break;
        }
      }
      await sleep(80);
      if (ok && editorMatches(input, canonical)) return true;
    }

    return editorMatches(input, canonical);
  };

  const AUTH_NOTICE_PATTERN =
    /checkpoint|challenge|captcha|login|xác minh danh tính|xác nhận tài khoản|nhập mã bảo mật|phê duyệt đăng nhập|confirm your identity|security check|verify your account|session expired|phiên đã hết hạn/i;

  const RESTRICTION_NOTICE_PATTERN =
    /\bspam\b|temporarily blocked|you'?re blocked|account restricted|has been locked|account.*disabled|account.*suspended|going too fast|misusing this feature|limit how often|restrict(ed)? from posting|cannot post right now|can'?t post right now|feature.*unavailable|goes against.*community standards|violates.*community standards|try again later|tạm thời bị chặn|bị chặn tạm thời|chặn sử dụng tính năng|tính năng.*tạm thời bị chặn|tính năng hiện không khả dụng|tài khoản.*bị hạn chế|tài khoản.*bị khóa|đã bị khóa|bị vô hiệu hóa|tạm khóa|bị hạn chế|hạn chế đăng|hạn chế tính năng|hạn chế tần suất|quá nhanh|thao tác quá nhanh|đăng quá nhiều|lạm dụng|tiêu chuẩn cộng đồng|vi phạm tiêu chuẩn|bị gắn cờ|không thể đăng bài.*lúc này|bạn không thể đăng.*nhóm|tạm ngừng đăng|thử lại sau/i;

  const isNonFeedNoticeElement = (el: Element): boolean =>
    visible(el) && !el.closest('[role=article]') && !el.closest('[contenteditable=true]');

  const readSystemNoticeTexts = (): string[] => {
    const alertTexts = [...document.querySelectorAll('[role=alert],[role=status]')]
      .filter(isNonFeedNoticeElement)
      .map((e) => (e.textContent ?? '').replace(/\s+/g, ' ').trim())
      .filter(Boolean);

    const modalTexts = [...document.querySelectorAll<HTMLElement>('[role=dialog]')]
      .filter(
        (dlg) =>
          visible(dlg) &&
          dlg !== run?.dialog &&
          !dlg.querySelector('[role=article]') &&
          !dlg.querySelector('[contenteditable=true][role=textbox]')
      )
      .map((dlg) => (dlg.textContent ?? '').replace(/\s+/g, ' ').trim())
      .filter((txt) => txt.length > 0 && txt.length <= 1500);

    return [...new Set([...alertTexts, ...modalTexts])];
  };

  const guard = () => {
    if (!run || run.cancelled) throw Error('CANCELLED');
    if (
      /checkpoint|challenge|captcha|login|locked/i.test(location.pathname) ||
      [...document.querySelectorAll('input[type=password],iframe[src*="captcha"]')].some(visible)
    ) {
      throw Error('AUTH_REQUIRED:Facebook yêu cầu đăng nhập hoặc xác nhận bảo mật.');
    }
    const normalizedPath = location.pathname.replace(/\/$/, '');
    if (
      location.origin !== 'https://www.facebook.com' ||
      (run.submitted ? !normalizedPath.startsWith(run.path) : normalizedPath !== run.path)
    ) {
      throw Error('DOM_CHANGED:Trang nhóm Facebook đã chuyển hướng ngoài dự kiến.');
    }
    const notices = readSystemNoticeTexts();
    const restrictionHit = notices.find((txt) => RESTRICTION_NOTICE_PATTERN.test(txt));
    if (restrictionHit) {
      throw Error(`RESTRICTION:${restrictionHit.slice(0, 300)}`);
    }
    const authHit = notices.find((txt) => AUTH_NOTICE_PATTERN.test(txt));
    if (authHit) {
      throw Error(`AUTH_REQUIRED:${authHit.slice(0, 300)}`);
    }
  };

  const wait = <T>(find: () => T | null, ms = 20000, timeoutMsg = 'DOM_CHANGED:Hết thời gian chờ giao diện Facebook.'): Promise<T> =>
    new Promise((resolve, reject) => {
      let done = false;
      const end = (error?: unknown, value?: T) => {
        if (done) return;
        done = true;
        observer.disconnect();
        clearTimeout(timer);
        clearInterval(cancelCheck);
        error ? reject(error) : resolve(value!);
      };
      const check = () => {
        try {
          guard();
          const found = find();
          if (found) end(undefined, found);
        } catch (error) {
          end(error);
        }
      };
      const observer = new MutationObserver(check);
      const timer = setTimeout(() => end(Error(timeoutMsg)), ms);
      const cancelCheck = setInterval(check, 500);
      observer.observe(document.documentElement, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true,
      });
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

  const editor = () => {
    const editors = [...run!.dialog!.querySelectorAll<HTMLElement>('[contenteditable=true][role=textbox]')].filter(visible);
    if (editors.length !== 1) throw Error('COMPOSER_UNAVAILABLE:Không tìm thấy ô nhập nội dung bài viết.');
    return editors[0];
  };

  const postButton = () => {
    const editorEl = [...run!.dialog!.querySelectorAll<HTMLElement>('[contenteditable=true][role=textbox]')].find(visible);
    const extraSubmit = new Set((run?.extraSubmitLabels ?? []).map((s) => s.toLowerCase()));
    const submitRegex = /^(Post|Đăng|Đăng bài|Submit|Gửi)$/i;
    const matched = [...run!.dialog!.querySelectorAll<HTMLElement>('[role=button],button')].filter((e) => {
      if (!visible(e)) return false;
      const label = (e.getAttribute('aria-label') || e.innerText || '').replace(/\s+/g, ' ').trim();
      return submitRegex.test(label) || extraSubmit.has(label.toLowerCase());
    });
    const found = matched
      .filter((el, _, arr) => !arr.some((other) => other !== el && el.contains(other)))
      .filter(
        (e) =>
          (!editorEl || !editorEl.contains(e)) &&
          e.getAttribute('aria-disabled') !== 'true' &&
          !(e instanceof HTMLButtonElement && e.disabled) &&
          getComputedStyle(e).pointerEvents !== 'none' &&
          getComputedStyle(e).cursor !== 'not-allowed'
      );
    if (found.length === 0) return null;
    return found[found.length - 1];
  };

  const NON_POSTABLE_GROUP_PATTERN =
    /(nội dung này hiện không hiển thị|this content isn't available|trang này hiện không hiển thị|bạn đã bị chặn khỏi nhóm|nhóm tạm dừng|group paused|chỉ quản trị viên mới có thể đăng|only admins can post)/i;

  const UPLOAD_ERROR_PATTERN =
    /(không thể tải file của bạn lên|không thể tải tệp của bạn lên|tệp không được hỗ trợ|file couldn't be uploaded|couldn't upload|cannot upload|unable to upload|unsupported file|file is too large|vượt quá kích thước)/i;

  const shortenUploadFilename = (name: string, extOverride?: string): string => {
    const cleanExt = extOverride ?? (name.match(/\.[a-z0-9]{2,5}$/i)?.[0]?.toLowerCase() || '.jpg');
    const tag = Math.random().toString(36).slice(2, 8);
    return name.length > 44 || extOverride ? `photo_${tag}${cleanExt}` : name;
  };

  const normalizeUploadFile = async (
    bytes: ArrayBuffer[],
    name: string,
    mime: string,
    antiSpam: boolean
  ): Promise<File> => {
    const rawBlob = new Blob(bytes, { type: mime });
    const isWebp = mime === 'image/webp' || /\.webp$/i.test(name);
    const isMorphableRaster =
      isWebp ||
      (antiSpam &&
        (mime === 'image/jpeg' ||
          mime === 'image/png' ||
          /\.(jpe?g|png)$/i.test(name)));
    if (!isMorphableRaster) {
      return new File([rawBlob], shortenUploadFilename(name), { type: mime });
    }
    // Convert WebP -> JPEG and, in anti-spam mode, apply imperceptible edge trim + micro JPEG re-encode
    // so every group post gets a fresh baseline sRGB JPEG hash and clean short filename.
    try {
      const bitmap = await createImageBitmap(rawBlob);
      const trimLeft = antiSpam && bitmap.width >= 100 ? Math.floor(Math.random() * 2) : 0;
      const trimRight = antiSpam && bitmap.width >= 100 ? Math.floor(Math.random() * 2) : 0;
      const trimTop = antiSpam && bitmap.height >= 100 ? Math.floor(Math.random() * 2) : 0;
      const trimBottom = antiSpam && bitmap.height >= 100 ? Math.floor(Math.random() * 2) : 0;
      const srcW = Math.max(1, bitmap.width - trimLeft - trimRight);
      const srcH = Math.max(1, bitmap.height - trimTop - trimBottom);
      const canvas = document.createElement('canvas');
      canvas.width = srcW;
      canvas.height = srcH;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(bitmap, trimLeft, trimTop, srcW, srcH, 0, 0, srcW, srcH);
        bitmap.close();
        if (antiSpam) {
          const px = Math.floor(Math.random() * Math.min(8, srcW));
          const py = Math.floor(Math.random() * Math.min(8, srcH));
          ctx.fillStyle = Math.random() > 0.5 ? 'rgba(255,255,255,0.02)' : 'rgba(0,0,0,0.02)';
          ctx.fillRect(px, py, 1, 1);
        }
        const quality = antiSpam ? 0.86 + Math.random() * 0.08 : 0.9;
        const jpegBlob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob((b) => resolve(b), 'image/jpeg', quality)
        );
        if (jpegBlob && jpegBlob.size > 0) {
          return new File([jpegBlob], shortenUploadFilename(name, '.jpg'), { type: 'image/jpeg' });
        }
      } else {
        bitmap.close();
      }
    } catch {
      // Fall back cleanly if bitmap decode fails.
    }
    return new File([rawBlob], shortenUploadFilename(name), { type: mime });
  };

  const matchesUploadError = (text: string) => {
    if (UPLOAD_ERROR_PATTERN.test(text)) return true;
    const lower = text.toLowerCase();
    return (run?.extraUploadErrors ?? []).some((p) => lower.includes(p.toLowerCase()));
  };

  const matchesNonPostable = (text: string) => {
    if (NON_POSTABLE_GROUP_PATTERN.test(text)) return true;
    const lower = text.toLowerCase();
    return (run?.extraNonPostable ?? []).some((p) => lower.includes(p.toLowerCase()));
  };

  const findDialogInlineError = (dlg: Element): string | null => {
    const candidates = [...dlg.querySelectorAll<HTMLElement>('[role=alert],[role=status],span,div')]
      .filter((e) => visible(e) && !e.closest('[contenteditable=true]'))
      .map((e) => (e.textContent ?? '').replace(/\s+/g, ' ').trim())
      .filter((t) => t.length > 0 && t.length <= 900);
    return candidates.find((t) => matchesUploadError(t)) ?? null;
  };

  const execute = async (message: any) => {
    if (message.command === 'begin') {
      if (run && !run.cancelled) throw Error('COMPOSER_UNAVAILABLE:Một hộp soạn bài khác đang hoạt động.');
      const expected = new URL(message.url);
      if (expected.origin !== 'https://www.facebook.com' || !/^\/groups\/[^/]+\/?$/.test(expected.pathname)) {
        throw Error('DOM_CHANGED:URL nhóm đích không đúng định dạng Facebook Group.');
      }
      const rcPatterns = message.remoteConfig?.patterns ?? {};
      run = {
        token: message.token,
        path: expected.pathname.replace(/\/$/, ''),
        text: String(message.text),
        antiSpam: message.antiSpam !== false,
        dialog: null,
        submitted: false,
        cancelled: false,
        files: [],
        chunks: [],
        chunkBytes: 0,
        expectedChunks: 0,
        extraPhotoLabels: Array.isArray(rcPatterns.photoButtonLabels) ? rcPatterns.photoButtonLabels : [],
        extraSubmitLabels: Array.isArray(rcPatterns.submitLabels) ? rcPatterns.submitLabels : [],
        extraUploadErrors: Array.isArray(rcPatterns.uploadErrorExtra) ? rcPatterns.uploadErrorExtra : [],
        extraNonPostable: Array.isArray(rcPatterns.nonPostableExtra) ? rcPatterns.nonPostableExtra : [],
      };
      guard();
      if (run.antiSpam) {
        try {
          window.scrollBy({ top: 100 + Math.floor(Math.random() * 200), behavior: 'smooth' });
        } catch {}
        await sleep(900 + Math.floor(Math.random() * 1300));
        guard();
      }
      // Never replace an editor the user already opened or populated.
      if (
        [...document.querySelectorAll('[role=dialog]')].some(
          (dlg) => visible(dlg) && Boolean(dlg.querySelector('[contenteditable=true][role=textbox]'))
        )
      ) {
        throw Error('COMPOSER_UNAVAILABLE:Đang có hộp soạn bài mở sẵn trong tab Facebook.');
      }

      const composerPattern =
        /^(Write something|Create a public post|Create post|Write post|Share something|Start a discussion|Viết gì đó|Hãy viết gì đó|Bạn viết gì đi|Viết bài|Tạo bài viết công khai|Tạo bài viết|Chia sẻ điều gì đó|Bắt đầu thảo luận|What's on your mind|Bạn đang nghĩ gì)([.\s…?].*)?$/i;

      const findComposerTrigger = () => {
        const root = document.querySelector('[role=main]') ?? document.body;
        const found = buttons(root, composerPattern);
        if (found.length > 0) return found[0];
        // Fail fast if Facebook explicitly tells us this group cannot be viewed or joined/posted.
        const mainText = (root.textContent ?? '').replace(/\s+/g, ' ');
        if (matchesNonPostable(mainText)) {
          throw Error('COMPOSER_UNAVAILABLE:Nhóm này không hỗ trợ đăng bài hoặc nội dung không khả dụng.');
        }
        const joinBtns = buttons(root, /^(Tham gia nhóm|Join group)$/i);
        if (joinBtns.length > 0) {
          throw Error('COMPOSER_UNAVAILABLE:Bạn chưa tham gia nhóm Facebook này.');
        }
        return null;
      };

      const trigger = await wait(
        findComposerTrigger,
        12000,
        'COMPOSER_UNAVAILABLE:Nhóm này không hiển thị khung tạo bài (có thể bạn chưa tham gia hoặc bị hạn chế đăng).'
      );
      trigger.scrollIntoView({ block: 'center' });
      trigger.click();

      run.dialog = await wait(() => {
        const found = [...document.querySelectorAll<HTMLElement>('[role=dialog]')].filter(
          (e) => visible(e) && e.querySelector('[contenteditable=true][role=textbox]')
        );
        return found.length === 1 ? found[0] : null;
      }, 20000, 'COMPOSER_UNAVAILABLE:Không mở được hộp thoại soạn bài viết.');

      await sleep(200);
      const input = editor();
      if (normalize(input.innerText)) throw Error('CONTENT_MISMATCH:Hộp soạn bài đã có sẵn văn bản.');
      if (run.text && !(await insertFormattedText(input, run.text))) {
        throw Error('CONTENT_MISMATCH:Nội dung trong khung soạn bài không giữ đúng định dạng hoặc xuống dòng.');
      }
      if (!editorMatches(input, run.text)) {
        throw Error('CONTENT_MISMATCH:Nội dung trong khung soạn bài không khớp với bài gốc.');
      }
      return { ready: true };
    }

    if (!run || message.token !== run.token) throw Error('CANCELLED');
    if (message.command === 'cancel') {
      run.cancelled = true;
      return { cancelled: true };
    }
    guard();
    if (run.submitted) throw Error('CANCELLED');

    if (message.command === 'file-begin') {
      if (run.chunks.length) throw Error('MEDIA_FAILED');
      run.expectedChunks = Number(message.chunks);
      run.chunkBytes = 0;
      return { ready: true };
    }
    if (message.command === 'file-chunk') {
      if (message.index !== run.chunks.length || typeof message.data !== 'string' || message.data.length > 1400000) {
        throw Error('MEDIA_FAILED:Gói dữ liệu media không hợp lệ.');
      }
      const data = Uint8Array.from(atob(message.data), (c) => c.charCodeAt(0));
      run.chunkBytes += data.byteLength;
      if (run.chunkBytes > 104857600) throw Error('MEDIA_FAILED:Dung lượng tệp vượt quá 100MB.');
      run.chunks.push(data);
      return { received: true };
    }
    if (message.command === 'file-end') {
      if (run.chunks.length !== run.expectedChunks || run.chunkBytes !== message.size) {
        throw Error('MEDIA_FAILED:Tệp media nhận được không đủ dữ liệu.');
      }
      const converted = await normalizeUploadFile(
        run.chunks.map((chunk) => chunk.buffer as ArrayBuffer),
        String(message.name),
        String(message.mime),
        run.antiSpam
      );
      run.files.push(converted);
      run.chunks = [];
      run.chunkBytes = 0;
      return { received: true };
    }

    if (message.command === 'attach') {
      const initialInputs = new Set(document.querySelectorAll<HTMLInputElement>('input[type=file]'));
      let photoClicked = false;
      const matchesAccept = (e: HTMLInputElement) =>
        run!.files.every((file) => {
          if (!e.accept) return true;
          return e.accept.split(',').some((part) => {
            const accept = part.trim().toLowerCase();
            if (!accept || accept === '*/*' || accept === file.type) return true;
            if (accept === file.type.split('/')[0] + '/*') return true;
            if (file.type === 'image/jpeg' && (accept === '.jpg' || accept === '.jpeg')) return true;
            return accept.startsWith('.') && file.name.toLowerCase().endsWith(accept);
          });
        });

      const findInput = () => {
        const all = [...document.querySelectorAll<HTMLInputElement>('input[type=file]')];
        const dialogScoped = all.filter((e) => run!.dialog!.contains(e) && matchesAccept(e));
        const multiInDialog = dialogScoped.find((e) => e.multiple);
        if (multiInDialog) return multiInDialog;
        if (dialogScoped.length > 0 && run!.files.length === 1) return dialogScoped[0];

        if (photoClicked) {
          const newlyMounted = all.filter((e) => !initialInputs.has(e) && matchesAccept(e));
          const multiNew = newlyMounted.find((e) => e.multiple);
          if (multiNew) return multiNew;
          if (newlyMounted.length > 0 && run!.files.length === 1) return newlyMounted[0];
        }
        return null;
      };

      const countRemoveBtns = () =>
        buttons(
          run!.dialog!,
          /^(Remove(\s+(photo|video|attachment|media|file))?|Edit(\s+all)?|Xóa(\s+(ảnh|video|tệp))?|Gỡ(\s+(bỏ|ảnh|video|tệp))?|Chỉnh sửa(\s+tất cả)?)(\s|$)/i
        ).length;

      // Expand Photo/video dropzone cleanly before assigning files if no media dropzone is mounted yet.
      const hasDropzoneText = /thêm ảnh\/video|add photos\/videos|kéo và thả|drag and drop/i.test(
        run.dialog!.textContent ?? ''
      );
      if (!findInput() || (!hasDropzoneText && countRemoveBtns() === 0)) {
        const extraPhoto = new Set((run.extraPhotoLabels ?? []).map((s) => s.toLowerCase()));
        const photoRegex = /^(?:thêm\s+)?(?:photo|ảnh|hình ảnh|video)(?:\s*(?:\/|hoặc|và|and)\s*(?:video|ảnh))?(?:\s+vào\s+bài\s+viết)?$/i;
        const matchedPhoto = [...run.dialog!.querySelectorAll<HTMLElement>('[role=button],button')].filter((e) => {
          if (!visible(e)) return false;
          const label = (e.getAttribute('aria-label') || e.innerText || '').replace(/\s+/g, ' ').trim();
          return photoRegex.test(label) || extraPhoto.has(label.toLowerCase());
        });
        const photo = matchedPhoto.filter((el, _, arr) => !arr.some((other) => other !== el && el.contains(other)));
        let trigger = photo[0] ?? null;
        if (!trigger) {
          const addRow = [...run.dialog!.querySelectorAll<HTMLElement>('*')]
            .filter((e) => visible(e) && /^(Thêm vào bài viết của bạn|Add to your post)$/i.test((e.textContent ?? '').trim()))
            .at(-1);
          let row = addRow?.parentElement;
          for (let depth = 0; row && depth < 4 && !trigger; depth++, row = row.parentElement) {
            const icons = [...row.querySelectorAll<HTMLElement>('[role=button],button')]
              .filter((e) => visible(e) && !e.contains(addRow!));
            // This row contains the photo, tag, location and emoji controls.
            if (icons.length >= 3 && icons.length <= 6) trigger = icons[0];
          }
        }
        if (trigger) {
          photoClicked = true;
          trigger.click();
          await sleep(350);
        } else if (!findInput()) {
          throw Error('MEDIA_FAILED:Không tìm thấy nút đính kèm ảnh/video trong hộp soạn bài.');
        }
      }

      const input = await wait(findInput, 20000, 'MEDIA_FAILED:Không tìm thấy ô chọn tệp ảnh/video.');
      const existingMedia = new Set(
        [...run.dialog!.querySelectorAll<HTMLImageElement | HTMLVideoElement>('img,video')]
          .map((node) => node.currentSrc || node.src)
          .filter(Boolean)
      );
      const files = new DataTransfer();
      for (const file of run.files) files.items.add(file);
      input.files = files.files;
      // Dispatch only 'change' on file inputs (matches native file picker and avoids double React upload).
      input.dispatchEvent(new Event('change', { bubbles: true }));
      // Let React/Comet mount thumbnail previews and upload progressbars before polling.
      await sleep(800);

      const expectedCount = run.files.length;
      const countPreviews = () =>
        [...run!.dialog!.querySelectorAll<HTMLImageElement | HTMLVideoElement>('img,video')].filter((node) => {
          if (!visible(node)) return false;
          const src = node.currentSrc || node.src || '';
          if (!src || existingMedia.has(src)) return false;
          if (node instanceof HTMLVideoElement) return true;
          if ((src.startsWith('blob:') || src.startsWith('data:')) && node.naturalWidth > 0) return true;
          return node.naturalWidth >= 80 && node.naturalHeight >= 80;
        }).length;

      // If input.change produced zero reaction after 8s, try a DragEvent drop fallback on the dialog/editor.
      let dropTried = false;
      const attachStartedAt = Date.now();
      const attachDone = () => {
        const inlineErr = findDialogInlineError(run!.dialog!);
        if (inlineErr) {
          throw Error(`MEDIA_FAILED:${inlineErr.slice(0, 260)}`);
        }
        const sysErr = readSystemNoticeTexts().find((t) => matchesUploadError(t));
        if (sysErr) {
          throw Error(`MEDIA_FAILED:${sysErr.slice(0, 260)}`);
        }
        const busy = [...run!.dialog!.querySelectorAll('[role=progressbar],[aria-busy=true]')].some(visible);
        const removeBtns = countRemoveBtns();
        const previews = countPreviews();
        if (!busy && !removeBtns && !previews && !dropTried && Date.now() - attachStartedAt >= 8000) {
          dropTried = true;
          try {
            const targetEl =
              [...run!.dialog!.querySelectorAll<HTMLElement>('[contenteditable=true][role=textbox]')].find(visible) ??
              run!.dialog!;
            targetEl.dispatchEvent(
              new DragEvent('drop', {
                dataTransfer: files,
                bubbles: true,
                cancelable: true,
              })
            );
          } catch {
            // Ignore drop fallback errors cleanly.
          }
        }
        const allAttached =
          previews >= expectedCount ||
          removeBtns >= expectedCount ||
          (expectedCount === 1 && removeBtns >= 1) ||
          (removeBtns >= 1 && previews >= 1 && Date.now() - attachStartedAt >= 4000);
        return !busy && allAttached && postButton() ? true : null;
      };
      await wait(attachDone, 65000, 'MEDIA_FAILED:Tải ảnh/video lên hộp soạn bài Facebook thất bại hoặc quá thời gian.');
      // Confirm uploads stay settled for 1s so multi-file queues don't click Đăng between images.
      await sleep(1000);
      await wait(attachDone, 20000, 'MEDIA_FAILED:Ảnh/video vẫn đang tải dở lên Facebook.');

      run.files = [];
      return { attached: true };
    }

    if (message.command === 'submit') {
      if (!editorMatches(editor(), run.text)) {
        throw Error('CONTENT_MISMATCH:Nội dung trước khi bấm Đăng không khớp.');
      }
      const button = postButton();
      if (!button) throw Error('DOM_CHANGED:Nút Đăng chưa khả dụng hoặc không xác định.');

      const baselineAlerts = new Set(
        [...document.querySelectorAll('[role=alert],[role=status]')]
          .filter(visible)
          .map((e) => (e.textContent ?? '').replace(/\s+/g, ' ').trim())
          .filter(Boolean)
      );
      const firstLine = run.text
        .split(/\r?\n/)
        .map((line) => line.replace(/[ \t]+/g, ' ').trim())
        .find((line) => line.length >= 10);
      const postSnippet = firstLine ? firstLine.slice(0, 40).toLowerCase() : '';

      if (run.antiSpam) {
        await sleep(900 + Math.floor(Math.random() * 900));
        guard();
      }
      // Mark before the click: navigation/timeout after this point is uncertain,
      // and this run can never click Post a second time.
      run.submitted = true;
      const submitStartedAt = Date.now();
      button.scrollIntoView({ block: 'center' });
      button.focus();
      button.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      button.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
      button.click();

      await wait(() => {
        if (!run!.dialog!.isConnected || !visible(run!.dialog!)) return true;
        const inlineErr = findDialogInlineError(run!.dialog!);
        if (inlineErr) throw Error(`MEDIA_FAILED:${inlineErr.slice(0, 260)}`);
        const dlgNotices = [...run!.dialog!.querySelectorAll('[role=alert]')]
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
      }, 60000, 'SUBMISSION_SENT:Facebook chưa đóng khung soạn bài sau khi bấm Đăng; hãy kiểm tra tab trước khi thử lại.');

      // Wait for Facebook's optimistic modal dismiss to actually finish posting & settling
      // before browserPublisher considers closing the tab.
      const dialogClosedAt = Date.now();
      const maxSettleDeadline = dialogClosedAt + 35000;
      let keepTabOpen = false;
      let confirmedAt: number | null = null;

      while (Date.now() < maxSettleDeadline) {
        guard();
        const notices = readSystemNoticeTexts().filter((txt) => !baselineAlerts.has(txt));

        const restrictionNotice = notices.find((txt) => RESTRICTION_NOTICE_PATTERN.test(txt));
        if (restrictionNotice) {
          throw Error(`RESTRICTION:${restrictionNotice.slice(0, 300)}`);
        }
        const authNotice = notices.find((txt) => AUTH_NOTICE_PATTERN.test(txt));
        if (authNotice) {
          throw Error(`AUTH_REQUIRED:${authNotice.slice(0, 300)}`);
        }
        const blockingNotice = notices.find((txt) =>
          /không thể đăng|đã xảy ra lỗi|không thành công|couldn't post|could not post|failed to post|something went wrong|you can't post/i.test(
            txt
          )
        );
        if (blockingNotice) {
          throw Error(`SUBMISSION_SENT:${blockingNotice.slice(0, 300)}`);
        }

        const overlayBusy = [...document.querySelectorAll('[role=progressbar],[aria-busy=true]')]
          .filter((el) => visible(el) && !el.closest('[role=article]'))
          .length > 0;
        const statusTextBusy = notices.some((txt) =>
          /đang đăng|đang tải lên|đang gửi|posting|uploading|publishing|sending/i.test(txt)
        );
        const busy = overlayBusy || statusTextBusy;

        const hasFollowUpDialog = [...document.querySelectorAll<HTMLElement>('[role=dialog]')].some(
          (dlg) =>
            visible(dlg) &&
            dlg !== run!.dialog &&
            Boolean(dlg.querySelector('input,textarea,[contenteditable=true],button,[role=button]')) &&
            !/(bài viết.*đã được đăng|đang chờ phê duyệt|pending approval|post submitted)/i.test(
              dlg.textContent ?? ''
            )
        );

        const confirmationNotice = notices.some((txt) =>
          /bài viết.*đã được đăng|bài viết.*đang chờ|chờ phê duyệt|đã gửi.*phê duyệt|đã đăng bài|your post.*published|your post is pending|pending approval|post submitted/i.test(
            txt
          )
        );
        const redirectedToPost =
          location.pathname.replace(/\/$/, '').length > run.path.length &&
          /\/(posts|permalink|pending)\b/i.test(location.pathname);
        const snippetInFeed =
          Boolean(postSnippet) &&
          [...document.querySelectorAll('[role=main] [role=article]')].some(
            (art) => visible(art) && (art.textContent ?? '').toLowerCase().includes(postSnippet)
          );

        if ((confirmationNotice || redirectedToPost || snippetInFeed) && confirmedAt === null) {
          confirmedAt = Date.now();
        }

        const elapsedSinceClick = Date.now() - submitStartedAt;
        const elapsedSinceClose = Date.now() - dialogClosedAt;

        if (!busy) {
          if (hasFollowUpDialog && elapsedSinceClose >= 4000) {
            keepTabOpen = true;
            break;
          }
          if (confirmedAt !== null && Date.now() - confirmedAt >= 3000 && elapsedSinceClick >= 6000) {
            break;
          }
          if (elapsedSinceClick >= 10000 && elapsedSinceClose >= 8000) {
            break;
          }
        }
        await sleep(400);
      }

      return { submitted: true, composerClosed: true, settled: !keepTabOpen, keepTabOpen };
    }

    throw Error('DOM_CHANGED');
  };

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || message?.kind !== 'FB_POST_PRO_BROWSER') return false;
    void execute(message)
      .then((data) => respond({ ok: true, data }))
      .catch((error) => respond({ ok: false, error: error instanceof Error ? error.message : 'DOM_CHANGED' }));
    return true;
  });
})();
