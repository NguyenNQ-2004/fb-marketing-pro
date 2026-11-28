import { useEffect, useRef } from 'react';
import { apiClient } from './apiClient';
import { apiAppService } from './apiService';
import { IS_DEMO_MODE } from '../config/demoConfig';

export function useExtensionAutoConnect(user: { id: string; displayName: string } | null, loading: boolean) {
  const seen = useRef(new Set<string>());
  const previousUserId = useRef<string | null>(null);
  useEffect(() => {
    // The bridge runs on every first-party page so the extension can use the
    // already-open app tab instead of a visible technical handoff page.
    if (IS_DEMO_MODE || loading || location.origin !== 'https://fb-marketing-pro.vercel.app') return;
    if (user?.id && previousUserId.current !== user.id) {
      previousUserId.current = user.id;
      window.postMessage({ type: 'FB_POST_PRO_WEB_READY', userId: user.id }, location.origin);
    } else if (!user && previousUserId.current) {
      previousUserId.current = null;
      window.postMessage({ type: 'FB_POST_PRO_WEB_LOGOUT' }, location.origin);
    }
    const listener = (event: MessageEvent) => {
      if (event.source !== window || event.origin !== location.origin) return;
      if (event.data?.type === 'FB_POST_PRO_EXTENSION_READY') {
        if (user) window.postMessage({ type: 'FB_POST_PRO_WEB_READY', userId: user.id }, location.origin);
        return;
      }
      if (event.data?.type === 'FB_POST_PRO_SYNC_UPDATED') {
        if (user) void apiAppService.reload().catch(() => {});
        return;
      }
      const requestId = event.data?.requestId;
      if (event.data?.type !== 'FB_POST_PRO_CONNECT_REQUEST' || typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(requestId) || seen.current.has(requestId)) return;
      if (seen.current.size >= 20) {
        const oldest = seen.current.values().next().value;
        if (oldest) seen.current.delete(oldest);
      }
      seen.current.add(requestId);
      if (!user) { window.postMessage({ type: 'FB_POST_PRO_CONNECT_RESULT', requestId, result: { ok: false, error: 'Hãy đăng nhập web FB POST PRO rồi mở lại extension.' } }, location.origin); return; }
      void apiClient.request('/extension/pairing-code', 'POST').then(data => {
        // One-use short-lived device challenge only; no web session credential.
        window.postMessage({ type: 'FB_POST_PRO_CONNECT_RESULT', requestId, result: { ok: true, code: data.code, userId: user.id, displayName: user.displayName } }, location.origin);
      }).catch(() => window.postMessage({ type: 'FB_POST_PRO_CONNECT_RESULT', requestId, result: { ok: false, error: 'Phiên web không khả dụng. Hãy đăng nhập lại FB POST PRO.' } }, location.origin));
    };
    window.addEventListener('message', listener);
    return () => window.removeEventListener('message', listener);
  }, [user?.id, user?.displayName, loading]);
}
