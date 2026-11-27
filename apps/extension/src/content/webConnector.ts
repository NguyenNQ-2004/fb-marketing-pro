// Exact first-party connector only. Never expose web access/refresh tokens.
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || sender.tab || message?.action !== 'auto-connect-web' || typeof message.requestId !== 'string') return false;
  if (location.origin !== 'https://fb-marketing-pro.vercel.app' || location.pathname !== '/extension-connect') return false;
  const requestId = message.requestId;
  const receive = (event: MessageEvent) => {
    if (event.source !== window || event.origin !== location.origin || event.data?.type !== 'FB_POST_PRO_CONNECT_RESULT' || event.data.requestId !== requestId) return;
    cleanup(); respond(event.data.result);
  };
  const cleanup = () => { clearTimeout(timeout); clearInterval(retry); window.removeEventListener('message', receive); };
  const request = () => window.postMessage({ type: 'FB_POST_PRO_CONNECT_REQUEST', requestId }, location.origin);
  const timeout = setTimeout(() => { cleanup(); respond({ ok: false, error: 'Hãy đăng nhập web FB POST PRO rồi mở lại extension.' }); }, 45000);
  const retry = setInterval(request, 500);
  window.addEventListener('message', receive); request();
  return true;
});
