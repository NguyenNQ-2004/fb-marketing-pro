import { getCachedMediaBytes, putCachedMediaBytes } from './mediaCache';
import { getRemoteExtensionConfig } from './remoteConfig';

type Api = (path: string, method?: string, body?: unknown) => Promise<any>;
type Attempt = {
  itemId: string;
  claim: string;
  token: string;
  tabId?: number;
  phase: string;
  submitted: boolean;
  cancelled: boolean;
  message: string;
  updatedAt: string;
};
const key = 'browserAttempt';
const reasons = new Set([
  'COMPOSER_UNAVAILABLE',
  'AUTH_REQUIRED',
  'RESTRICTION',
  'MEDIA_FAILED',
  'CONTENT_MISMATCH',
  'SUBMISSION_SENT',
  'DOM_CHANGED',
  'CANCELLED',
  'CONNECTION_LOST',
]);

function parseErrorReason(error: unknown): { reason: string; detail?: string } {
  const raw = error instanceof Error ? error.message : '';
  const idx = raw.indexOf(':');
  if (idx > 0) {
    const code = raw.slice(0, idx).trim();
    const detail = raw.slice(idx + 1).trim();
    if (reasons.has(code)) {
      return { reason: code, detail: detail || undefined };
    }
  }
  if (reasons.has(raw.trim())) {
    return { reason: raw.trim() };
  }
  return { reason: 'CONNECTION_LOST', detail: raw.trim() || undefined };
}

export function createBrowserPublisher(
  api: Api,
  onFinished?: (info: {
    itemId: string;
    outcome: 'SUBMITTED' | 'NOT_SUBMITTED' | 'UNKNOWN';
    reason: string;
    detail?: string;
  }) => void
) {
  let active: Attempt | null = null;
  let starting = false;

  const save = async () => {
    if (active) {
      await chrome.storage.session.set({
        [key]: { ...active, updatedAt: new Date().toISOString() },
      });
    }
  };
  const state = async () => {
    const value = active ?? ((await chrome.storage.session.get(key))[key] as Attempt | undefined);
    return value
      ? { itemId: value.itemId, phase: value.phase, message: value.message, tabId: value.tabId }
      : null;
  };
  const command = async (cmd: string, body: Record<string, unknown> = {}, timeoutMs = 35000) => {
    if (!active || active.cancelled) throw Error('CANCELLED');
    const tabId = active.tabId!;
    const msgPromise = chrome.tabs.sendMessage(tabId, {
      kind: 'FB_POST_PRO_BROWSER',
      token: active.token,
      command: cmd,
      ...body,
    });
    const result = await Promise.race([
      msgPromise,
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(Error('DOM_CHANGED:Tab Facebook không phản hồi quá thời gian.')), timeoutMs)
      ),
    ]);
    if (!result?.ok) throw Error(result?.error ?? 'DOM_CHANGED');
    return result.data;
  };
  const closeHelperTabIfSafe = async (tabId: number | undefined, targetUrl: string) => {
    if (!tabId) return;
    await new Promise((resolve) => setTimeout(resolve, 1500));
    try {
      const currentTab = await chrome.tabs.get(tabId);
      const current = new URL(currentTab.url ?? '');
      const target = new URL(targetUrl);
      const targetBasePath = target.pathname.replace(/\/$/, '');
      if (
        current.origin === target.origin &&
        current.pathname.replace(/\/$/, '').startsWith(targetBasePath)
      ) {
        await chrome.tabs.remove(tabId);
      }
    } catch {
      // The user may have closed or navigated the tab first.
    }
  };
  const heartbeat = async () => {
    if (!active || active.cancelled) return;
    await api(`/items/${active.itemId}/browser-heartbeat`, 'POST', { claim: active.claim });
    await save();
  };

  const execute = async (payload: any) => {
    let finalizing = false;
    let outcome: 'SUBMITTED' | 'NOT_SUBMITTED' | 'UNKNOWN' = 'NOT_SUBMITTED';
    let finalReason = 'CONNECTION_LOST';
    let finalDetail: string | undefined;
    const finishedItemId = active!.itemId;

    const timer = setInterval(() => {
      void heartbeat().catch(() => {
        if (active) {
          active.cancelled = true;
          active.message = 'Mất quyền giữ lượt đăng (heartbeat). Hãy kiểm tra lại trước khi thử lại.';
        }
      });
    }, 15000);
    const onTabRemoved = (removedTabId: number) => {
      if (active && active.tabId === removedTabId && !active.submitted) {
        active.cancelled = true;
      }
    };
    chrome.tabs.onRemoved.addListener(onTabRemoved);

    try {
      const remoteConfig = await getRemoteExtensionConfig().catch(() => null);
      const { antiSpamEnabled } = await chrome.storage.local.get('antiSpamEnabled');
      const antiSpam = antiSpamEnabled !== false;
      const tab = await chrome.tabs.create({ url: payload.url, active: true });
      if (!tab.id) throw Error('DOM_CHANGED:Không mở được tab nhóm Facebook.');
      active!.tabId = tab.id;
      await save();

      await new Promise<void>((resolve, reject) => {
        const tabLoadMs = remoteConfig?.commandTimeouts?.tabLoadMs ?? 30000;
        const timeout = setTimeout(() => {
          chrome.tabs.onUpdated.removeListener(listener);
          reject(Error('DOM_CHANGED:Tab nhóm Facebook tải quá lâu.'));
        }, tabLoadMs);
        const listener = (id: number, change: { status?: string }) => {
          if (id === tab.id && change.status === 'complete') {
            clearTimeout(timeout);
            chrome.tabs.onUpdated.removeListener(listener);
            resolve();
          }
        };
        chrome.tabs.onUpdated.addListener(listener);
        void chrome.tabs
          .get(tab.id!)
          .then((t) => {
            if (t.status === 'complete') {
              clearTimeout(timeout);
              chrome.tabs.onUpdated.removeListener(listener);
              resolve();
            }
          })
          .catch(reject);
      });

      if (active!.cancelled) throw Error('CANCELLED');
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        world: 'ISOLATED',
        files: ['groupComposer.js'],
      });
      active!.phase = 'PREPARING';
      await save();

      await command('begin', {
        url: payload.url,
        text: [payload.content, payload.link].filter(Boolean).join('\n\n'),
        antiSpam,
        ...(remoteConfig ? { remoteConfig } : {}),
      });

      for (const media of payload.media) {
        if (active!.cancelled) throw Error('CANCELLED');
        const url = new URL(media.url);
        if (
          !['https:', 'http:'].includes(url.protocol) ||
          (url.protocol === 'http:' && !['localhost', '127.0.0.1'].includes(url.hostname))
        ) {
          throw Error(`MEDIA_FAILED:URL tải tệp không hợp lệ (${url.origin}).`);
        }

        let bytes = await getCachedMediaBytes(String(media.id ?? ''), media.size, media.mime);
        if (!bytes) {
          if (!await chrome.permissions.contains({ origins: [url.origin + '/*'] })) {
            throw Error(`MEDIA_FAILED:Chưa có quyền tải tệp từ ${url.origin}.`);
          }
          let response: Response | null = null;
          let lastFetchError: unknown = null;
          for (let attemptIdx = 0; attemptIdx < 2; attemptIdx++) {
            try {
              response = await fetch(url, {
                credentials: 'omit',
                signal: AbortSignal.timeout(30000),
              });
              if (response.ok) break;
              lastFetchError = Error(`MEDIA_FAILED:Không tải được ảnh/video đính kèm (HTTP ${response.status}).`);
            } catch (fetchErr) {
              lastFetchError = fetchErr;
            }
            if (attemptIdx === 0) {
              await new Promise((r) => setTimeout(r, 800));
            }
          }
          if (!response || !response.ok) {
            throw lastFetchError instanceof Error
              ? lastFetchError
              : Error('MEDIA_FAILED:Không tải được ảnh/video đính kèm.');
          }
          const blob = await response.blob();
          if (blob.size !== media.size || blob.size > 104857600) {
            throw Error('MEDIA_FAILED:Kích thước tệp đính kèm không khớp.');
          }
          bytes = new Uint8Array(await blob.arrayBuffer());
          if (typeof media.id === 'string' && media.id) {
            void putCachedMediaBytes(media.id, media.size, media.mime, bytes);
          }
        }

        const size = 512 * 1024;
        const chunks = Math.ceil(bytes.length / size);
        await command('file-begin', { chunks });
        for (let n = 0; n < chunks; n++) {
          let binary = '';
          const chunk = bytes.subarray(n * size, (n + 1) * size);
          for (let i = 0; i < chunk.length; i += 8192) {
            binary += String.fromCharCode(...chunk.subarray(i, i + 8192));
          }
          await command('file-chunk', { index: n, data: btoa(binary) });
        }
        await command('file-end', { name: media.name, mime: media.mime, size: media.size });
      }

      if (payload.media.length) {
        await command('attach', {}, remoteConfig?.commandTimeouts?.attachMs ?? 100000);
      }
      // Recheck server authorization immediately before authorizing the DOM click.
      await heartbeat();
      active!.phase = 'SUBMITTING';
      active!.submitted = true;
      await save();

      const submitted = await command('submit', {}, remoteConfig?.commandTimeouts?.submitMs ?? 105000);
      if (!submitted?.composerClosed) throw Error('SUBMISSION_SENT:Chưa xác nhận Facebook đã đóng khung soạn bài.');
      outcome = 'SUBMITTED';
      finalReason = 'SUBMISSION_SENT';
      active!.phase = 'NEEDS_REVIEW';
      active!.message =
        'Đã bấm nút Đăng trên Facebook. Hãy kiểm tra nhóm trước khi xác nhận thành công (bài có thể đang chờ duyệt).';
      await save();
      finalizing = true;
      clearInterval(timer);
      await api(`/items/${active!.itemId}/browser-result`, 'POST', {
        claim: active!.claim,
        outcome: 'SUBMITTED',
        reason: 'SUBMISSION_SENT',
      });
      // Only close the tab created for this attempt after post-submit network & UI settle
      // cleanly without a follow-up prompt. Leave uncertain or interactive tabs open.
      if (submitted.settled !== false && !submitted.keepTabOpen) {
        await closeHelperTabIfSafe(tab.id, payload.url);
      }
    } catch (error) {
      clearInterval(timer);
      if (active) {
        const parsed = parseErrorReason(error);
        finalReason = parsed.reason;
        finalDetail = parsed.detail;
        outcome = active.submitted || finalizing ? 'UNKNOWN' : 'NOT_SUBMITTED';
        active.phase = outcome === 'UNKNOWN' ? 'NEEDS_REVIEW' : 'STOPPED';
        active.message =
          outcome === 'UNKNOWN'
            ? parsed.detail
              ? `${parsed.detail} (Kết quả chưa rõ — kiểm tra Facebook trước khi chạy lại).`
              : 'Kết quả chưa xác định. Không tự đăng lại; kiểm tra Facebook.'
            : parsed.detail
            ? `Đã dừng trước khi gửi (${parsed.reason}): ${parsed.detail}`
            : `Đã dừng trước khi gửi: ${parsed.reason}.`;
        await save();
        try {
          await api(`/items/${active.itemId}/browser-result`, 'POST', {
            claim: active.claim,
            outcome,
            reason: parsed.reason,
            ...(parsed.detail ? { detail: parsed.detail } : {}),
          });
        } catch {
          active.message += ' Chưa đồng bộ được kết quả; lease sẽ hết hạn và chuyển sang cần kiểm tra.';
          await save();
        }
        // Auto-close pre-submit failed tabs (except RESTRICTION/AUTH_REQUIRED which need user inspection)
        // so one restricted/unjoined group does not leave hung Facebook tabs behind.
        if (
          outcome === 'NOT_SUBMITTED' &&
          !['RESTRICTION', 'AUTH_REQUIRED'].includes(parsed.reason)
        ) {
          await closeHelperTabIfSafe(active.tabId, payload.url);
        }
      }
    } finally {
      clearInterval(timer);
      chrome.tabs.onRemoved.removeListener(onTabRemoved);
      active = null;
      void onFinished?.({ itemId: finishedItemId, outcome, reason: finalReason, detail: finalDetail });
    }
  };

  return {
    state,
    isBusy: () => Boolean(active || starting),
    async recover() {
      const previous = (await chrome.storage.session.get(key))[key] as Attempt | undefined;
      if (!previous || ['NEEDS_REVIEW', 'STOPPED', 'INTERRUPTED'].includes(previous.phase)) return;
      try {
        await api(`/items/${previous.itemId}/browser-result`, 'POST', {
          claim: previous.claim,
          outcome: 'UNKNOWN',
          reason: 'CONNECTION_LOST',
          detail: 'Extension khởi động lại giữa lượt chạy. Kiểm tra Facebook trước khi thao tác lại.',
        });
      } catch {}
      await chrome.storage.session.set({
        [key]: {
          ...previous,
          phase: 'INTERRUPTED',
          message: 'Phiên chạy bị gián đoạn. Kiểm tra Facebook trước khi thao tác lại.',
        },
      });
    },
    async start(itemId: string) {
      if (active || starting) throw Error('Một lượt đăng đang chạy.');
      starting = true;
      try {
        if (!await chrome.permissions.contains({ permissions: ['scripting'], origins: ['https://www.facebook.com/*'] })) {
          throw Error('Chưa cấp quyền thao tác Facebook.');
        }
        const payload = await api(`/items/${itemId}/browser-claim`, 'POST', {});
        active = {
          itemId,
          claim: payload.claim,
          token: crypto.randomUUID(),
          phase: 'OPENING',
          submitted: false,
          cancelled: false,
          message: 'Đang mở nhóm và chuẩn bị bài...',
          updatedAt: new Date().toISOString(),
        };
        await save();
        void execute(payload).catch(() => {});
        return { started: true };
      } finally {
        starting = false;
      }
    },
    async cancel() {
      if (!active) return;
      active.cancelled = true;
      if (active.tabId) {
        try {
          await chrome.tabs.sendMessage(active.tabId, {
            kind: 'FB_POST_PRO_BROWSER',
            token: active.token,
            command: 'cancel',
          });
        } catch {}
      }
      await save();
    },
  };
}
