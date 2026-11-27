import { useEffect, useRef } from 'react';
import { apiClient } from './apiClient';
import { IS_DEMO_MODE } from '../config/demoConfig';

export function useExtensionAutoConnect(user: { id: string; displayName: string } | null, loading: boolean) {
  const seen = useRef(new Set<string>());
  useEffect(() => {
    // The bridge runs on every first-party page so the extension can use the
    // already-open app tab instead of a visible technical handoff page.
    if (IS_DEMO_MODE || loading || location.origin !== 'https://fb-marketing-pro.vercel.app') return;
    const listener = (event: MessageEvent) => {
      const requestId = event.data?.requestId;
      if (event.source !== window || event.origin !== location.origin || event.data?.type !== 'FB_POST_PRO_CONNECT_REQUEST' || typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(requestId) || seen.current.has(requestId)) return;
      if (seen.current.size >= 20) return;
      seen.current.add(requestId);
      if (!user) { window.postMessage({ type: 'FB_POST_PRO_CONNECT_RESULT', requestId, result: { ok: false, error: 'Hãy đăng nhập web FB POST PRO rồi mở lại extension.' } }, location.origin); return; }
      void apiClient.request('/extension/pairing-code', 'POST').then(data => {
        // One-use short-lived device challenge only; no web session credential.
        window.postMessage({ type: 'FB_POST_PRO_CONNECT_RESULT', requestId, result: { ok: true, code: data.code, userId: user.id, displayName: user.displayName } }, location.origin);
      }).catch(() => window.postMessage({ type: 'FB_POST_PRO_CONNECT_RESULT', requestId, result: { ok: false, error: 'Phiên web không khả dụng. Hãy đăng nhập lại FB POST PRO.' } }, location.origin));
    };
    window.addEventListener('message', listener);
    return () => window.removeEventListener('message', listener);
  }, [user?.id, loading]);
}
