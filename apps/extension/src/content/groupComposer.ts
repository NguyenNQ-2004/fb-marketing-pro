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
    dialog: HTMLElement | null;
    submitted: boolean;
    cancelled: boolean;
    files: File[];
    chunks: Uint8Array[];
    chunkBytes: number;
    expectedChunks: number;
  };
  let run: Run | null = null;

  const visible = (e: Element) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
  const normalize = (text: string) =>
    text.replace(/\u00a0/g, ' ').replace(/\r\n?/g, '\n').replace(/\u200b/g, '')
      .split(/\n+/).map((line) => line.trim()).filter(Boolean).join('\n');
  // Facebook's editor treats a single multi-line insertText as one edit and can
  // collapse paragraph boundaries. Insert each paragraph explicitly.
  const insertParagraphs = (input: HTMLElement, text: string) => {
    const lines = text.replace(/\r\n?/g, '\n').split('\n');
    input.focus();
    for (let i = 0; i < lines.length; i++) {
      if (i && !document.execCommand('insertParagraph')) return false;
      if (lines[i] && !document.execCommand('insertText', false, lines[i])) return false;
    }
    return true;
  };

  const guard = () => {
    if (!run || run.cancelled) throw Error('CANCELLED');
    if (
      /checkpoint|challenge|captcha|login/i.test(location.pathname) ||
      [...document.querySelectorAll('input[type=password],iframe[src*="captcha"]')].some(visible)
    ) {
      throw Error('AUTH_REQUIRED:Facebook yêu cầu đăng nhập hoặc xác nhận bảo mật.');
    }
    if (location.origin !== 'https://www.facebook.com' || location.pathname.replace(/\/$/, '') !== run.path) {
      throw Error('DOM_CHANGED:Trang nhóm Facebook đã chuyển hướng ngoài dự kiến.');
    }
    const alerts = [...document.querySelectorAll('[role=alert]')]
      .filter(visible)
      .map((e) => e.textContent ?? '')
      .join(' ');
    if (/temporarily blocked|account restricted|try again later|tạm thời bị chặn|tài khoản bị hạn chế|thử lại sau/i.test(alerts)) {
      throw Error('RESTRICTION:Tài khoản Facebook đang bị hạn chế hoặc tạm chặn thao tác.');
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
    const matched = [...root.querySelectorAll<HTMLElement>('[role=button],button')].filter(
      (e) => visible(e) && pattern.test((e.getAttribute('aria-label') || e.innerText || '').trim())
    );
    return matched.filter((el, _, arr) => !arr.some((other) => other !== el && el.contains(other)));
  };

  const editor = () => {
    const editors = [...run!.dialog!.querySelectorAll<HTMLElement>('[contenteditable=true][role=textbox]')].filter(visible);
    if (editors.length !== 1) throw Error('COMPOSER_UNAVAILABLE:Không tìm thấy ô nhập nội dung bài viết.');
    return editors[0];
  };

  const postButton = () => {
    const found = buttons(run!.dialog!, /^(Post|Đăng|Submit|Gửi)$/i).filter(
      (e) => e.getAttribute('aria-disabled') !== 'true' && !(e instanceof HTMLButtonElement && e.disabled)
    );
    if (found.length !== 1) return null;
    return found[0];
  };

  const execute = async (message: any) => {
    if (message.command === 'begin') {
      if (run && !run.cancelled) throw Error('COMPOSER_UNAVAILABLE:Một hộp soạn bài khác đang hoạt động.');
      const expected = new URL(message.url);
      if (expected.origin !== 'https://www.facebook.com' || !/^\/groups\/[^/]+\/?$/.test(expected.pathname)) {
        throw Error('DOM_CHANGED:URL nhóm đích không đúng định dạng Facebook Group.');
      }
      run = {
        token: message.token,
        path: expected.pathname.replace(/\/$/, ''),
        text: String(message.text),
        dialog: null,
        submitted: false,
        cancelled: false,
        files: [],
        chunks: [],
        chunkBytes: 0,
        expectedChunks: 0,
      };
      guard();
      // Never replace an editor the user already opened or populated.
      if ([...document.querySelectorAll('[role=dialog]')].some(visible)) {
        throw Error('COMPOSER_UNAVAILABLE:Đang có hộp thoại mở sẵn trong tab Facebook.');
      }
      const root = document.querySelector('[role=main]') ?? document.body;
      const candidates = buttons(
        root,
        /^(Write something|Create a public post|Create post|Write post|Share something|Viết gì đó|Bạn viết gì đi|Viết bài|Tạo bài viết công khai|Tạo bài viết|Chia sẻ điều gì đó|What's on your mind|Bạn đang nghĩ gì)([.\s…?].*)?$/i
      );
      if (candidates.length === 0) {
        throw Error('COMPOSER_UNAVAILABLE:Nhóm này không hiển thị khung tạo bài (có thể bạn chưa tham gia hoặc bị hạn chế đăng).');
      }
      candidates[0].click();

      run.dialog = await wait(() => {
        const found = [...document.querySelectorAll<HTMLElement>('[role=dialog]')].filter(
          (e) => visible(e) && e.querySelector('[contenteditable=true][role=textbox]')
        );
        return found.length === 1 ? found[0] : null;
      }, 20000, 'COMPOSER_UNAVAILABLE:Không mở được hộp thoại soạn bài viết.');

      const input = editor();
      if (normalize(input.innerText)) throw Error('CONTENT_MISMATCH:Hộp soạn bài đã có sẵn văn bản.');
      if (run.text && !insertParagraphs(input, run.text)) {
        throw Error('CONTENT_MISMATCH:Không chèn được nội dung vào ô soạn bài.');
      }
      if (normalize(input.innerText) !== normalize(run.text)) {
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
      run.files.push(
        new File(
          run.chunks.map((chunk) => chunk.buffer as ArrayBuffer),
          String(message.name),
          { type: message.mime }
        )
      );
      run.chunks = [];
      run.chunkBytes = 0;
      return { received: true };
    }

    if (message.command === 'attach') {
      const initialInputs = new Set(document.querySelectorAll<HTMLInputElement>('input[type=file]'));
      let photoClicked = false;
      const findInput = () =>
        [...document.querySelectorAll<HTMLInputElement>('input[type=file]')]
          .filter((e) => run!.dialog!.contains(e) || (photoClicked && !initialInputs.has(e)))
          .filter((e) =>
            run!.files.every(
              (file) =>
                !e.accept ||
                e.accept.split(',').some((part) => {
                  const accept = part.trim();
                  return (
                    accept === '*/*' ||
                    accept === file.type ||
                    accept === file.type.split('/')[0] + '/*' ||
                    (file.name.toLowerCase().endsWith(accept.toLowerCase()) && accept.startsWith('.'))
                  );
                })
            )
          )
          .find((e) => run!.files.length === 1 || e.multiple) ?? null;

      if (!findInput()) {
        const photo = buttons(run.dialog!, /^(?:thêm\s+)?(?:photo|ảnh|hình ảnh)(?:\s*(?:\/|hoặc|và|and)\s*video)?(?:\s+vào\s+bài\s+viết)?$/i);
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
        if (!trigger) throw Error('MEDIA_FAILED:Không tìm thấy nút đính kèm ảnh/video trong hộp soạn bài.');
        photoClicked = true;
        trigger.click();
      }
      const input = await wait(findInput, 20000, 'MEDIA_FAILED:Không tìm thấy ô chọn tệp ảnh/video.');
      const existingPreviews = new Set(
        [...run.dialog!.querySelectorAll<HTMLImageElement>('img')].map((image) => image.currentSrc || image.src)
      );
      const files = new DataTransfer();
      for (const file of run.files) files.items.add(file);
      input.files = files.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));

      const expectedCount = run.files.length;
      await wait(() => {
        const busy = [...run!.dialog!.querySelectorAll('[role=progressbar],[aria-busy=true]')].some(visible);
        const removeBtns = buttons(
          run!.dialog!,
          /^(Remove photo|Remove video|Remove attachment|Edit all|Xóa ảnh|Xóa video|Gỡ ảnh|Gỡ video|Chỉnh sửa tất cả)/i
        ).length;
        const previews = [...run!.dialog!.querySelectorAll<HTMLImageElement>('img')]
          .filter((image) => visible(image) && !existingPreviews.has(image.currentSrc || image.src)
            && image.naturalWidth >= 100 && image.naturalHeight >= 100).length;
        return !busy && (removeBtns >= 1 || previews >= expectedCount) && postButton() ? true : null;
      }, 60000, 'MEDIA_FAILED:Tải ảnh/video lên hộp soạn bài Facebook thất bại hoặc quá thời gian.');

      run.files = [];
      return { attached: true };
    }

    if (message.command === 'submit') {
      if (normalize(editor().innerText) !== normalize(run.text)) {
        throw Error('CONTENT_MISMATCH:Nội dung trước khi bấm Đăng không khớp.');
      }
      const button = postButton();
      if (!button) throw Error('DOM_CHANGED:Nút Đăng chưa khả dụng hoặc không xác định.');
      // Mark before the click: navigation/timeout after this point is uncertain,
      // and this run can never click Post a second time.
      run.submitted = true;
      button.click();
      await wait(
        () => !run!.dialog!.isConnected || !visible(run!.dialog!) ? true : null,
        60000,
        'SUBMISSION_SENT:Facebook chưa đóng khung soạn bài sau khi bấm Đăng; hãy kiểm tra tab trước khi thử lại.'
      );
      return { submitted: true, composerClosed: true };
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
