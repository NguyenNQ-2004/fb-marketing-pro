// Exact first-party connector only. Never expose web access/refresh tokens.
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || sender.tab) return false;
  if (location.origin !== 'https://fb-marketing-pro.vercel.app') return false;

  if (message?.action === 'sync-updated') {
    window.postMessage(
      { type: 'FB_POST_PRO_SYNC_UPDATED', scope: typeof message.scope === 'string' ? message.scope : 'all' },
      location.origin
    );
    respond({ ok: true });
    return false;
  }

  if (message?.action !== 'auto-connect-web' || typeof message.requestId !== 'string') return false;
  const requestId = message.requestId;
  const receive = (event: MessageEvent) => {
    if (event.source !== window || event.origin !== location.origin || event.data?.type !== 'FB_POST_PRO_CONNECT_RESULT' || event.data.requestId !== requestId) return;
    cleanup();
    respond(event.data.result);
  };
  const cleanup = () => {
    clearTimeout(timeout);
    clearInterval(retry);
    window.removeEventListener('message', receive);
  };
  const request = () => window.postMessage({ type: 'FB_POST_PRO_CONNECT_REQUEST', requestId }, location.origin);
  const timeout = setTimeout(() => {
    cleanup();
    respond({ ok: false, error: 'Hãy đăng nhập web FB POST PRO rồi mở lại extension.' });
  }, 45000);
  const retry = setInterval(request, 500);
  window.addEventListener('message', receive);
  request();
  return true;
});

window.addEventListener('message', (event) => {
  if (event.source !== window || event.origin !== location.origin || location.origin !== 'https://fb-marketing-pro.vercel.app') return;
  if (event.data?.type === 'FB_POST_PRO_WEB_READY' && typeof event.data.userId === 'string') {
    void chrome.runtime.sendMessage({ action: 'web-session-ready', userId: event.data.userId }).catch(() => {});
  } else if (event.data?.type === 'FB_POST_PRO_WEB_LOGOUT') {
    void chrome.runtime.sendMessage({ action: 'web-session-logout' }).catch(() => {});
  }
});

// Covers the race where React reports login before document_idle injects us.
window.postMessage({ type: 'FB_POST_PRO_EXTENSION_READY' }, location.origin);
