import React, { useEffect, useRef, useState } from 'react';
import { demoMediaStorage, localMediaStorage } from '../services/mediaStorage';
import { IS_DEMO_MODE, IS_DESKTOP_APP } from '../config/demoConfig';
import { MediaService } from '../services/domainServices';
import type { MediaAttachment } from '../types/domain';

const IMAGE_CACHE_NAME = 'fb-post-pro-image-v1';
const inFlightDownloads = new Map<string, Promise<Blob | null>>();

async function downloadAndCacheImageBlob(mediaId: string, cacheKey: string, signedUrl: string): Promise<Blob | null> {
  const existing = inFlightDownloads.get(mediaId);
  if (existing) return existing;

  const task = (async () => {
    try {
      const response = await fetch(signedUrl, { credentials: 'omit' });
      if (!response.ok) return null;
      try {
        const cache = await caches.open(IMAGE_CACHE_NAME);
        await cache.put(cacheKey, response.clone());
      } catch {
        // Ignore quota or cache errors and still return blob.
      }
      const blob = await response.blob();
      return blob.size > 0 ? blob : null;
    } catch {
      return null;
    } finally {
      inFlightDownloads.delete(mediaId);
    }
  })();

  inFlightDownloads.set(mediaId, task);
  return task;
}

interface MediaPreviewProps {
  media: MediaAttachment;
  className?: string;
}

/**
 * Resolves a MediaAttachment's preview cleanly from IndexedDB / CacheStorage by stable media.id.
 * Avoids re-downloading Supabase Storage images across page reloads and task snapshots.
 */
export const MediaPreview: React.FC<MediaPreviewProps> = ({
  media,
  className = 'w-full h-full object-cover',
}) => {
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'unavailable'>('loading');
  const renewed = useRef(false);

  useEffect(() => {
    let cancelled = false;
    let createdObjectUrl: string | null = null;
    setStatus('loading');
    renewed.current = false;

    const finishWithUrl = (url: string | null, isObjectUrl = false) => {
      if (cancelled) {
        if (isObjectUrl && url) URL.revokeObjectURL(url);
        return;
      }
      if (url) {
        if (isObjectUrl) createdObjectUrl = url;
        setResolvedUrl(url);
        setStatus('ready');
      } else {
        setResolvedUrl(null);
        setStatus('unavailable');
      }
    };

    const resolveRemoteWithCache = async () => {
      // 1. Zero-egress local IndexedDB hit (saved at upload time on this browser)
      const localUrl = await localMediaStorage.getMediaPreviewUrl(media.id).catch(() => null);
      if (localUrl) {
        finishWithUrl(localUrl, false);
        return;
      }

      const cacheKey = `https://fb-marketing-pro.local/media-cache/${encodeURIComponent(media.id)}`;
      const canUseCache =
        media.mediaType === 'IMAGE' &&
        typeof caches !== 'undefined' &&
        typeof URL !== 'undefined';

      // 2. HTTP CacheStorage hit (previously fetched on this browser)
      if (canUseCache) {
        try {
          const cache = await caches.open(IMAGE_CACHE_NAME);
          const cached = await cache.match(cacheKey);
          if (cached) {
            const blob = await cached.blob();
            if (blob.size > 0) {
              finishWithUrl(URL.createObjectURL(blob), true);
              return;
            }
          }
        } catch {
          // Ignore cache access errors and resolve signed URL normally.
        }
      }

      // 3. Fallback: request short-lived signed URL on demand (multi-device or cleared browser cache)
      const signedUrl = media.previewUrl
        ? media.previewUrl
        : ((await MediaService.signed(media.id)).url as string);

      if (!signedUrl) {
        finishWithUrl(null);
        return;
      }

      if (canUseCache) {
        const blob = await downloadAndCacheImageBlob(media.id, cacheKey, signedUrl);
        if (blob) {
          finishWithUrl(URL.createObjectURL(blob), true);
          return;
        }
      }

      finishWithUrl(signedUrl);
    };

    const resolveDesktopMedia = async () => {
      const localUrl = await localMediaStorage.getMediaPreviewUrl(media.id).catch(() => null);
      if (localUrl) {
        finishWithUrl(localUrl, false);
        return;
      }
      finishWithUrl(media.previewUrl || `fbmedia://local/${encodeURIComponent(media.id)}`);
    };

    const promise = IS_DESKTOP_APP
      ? resolveDesktopMedia()
      : IS_DEMO_MODE
      ? demoMediaStorage.getMediaPreviewUrl(media.id).then((url) => {
          if (url) finishWithUrl(url);
          else if (media.previewUrl && /^https?:\/\//i.test(media.previewUrl)) finishWithUrl(media.previewUrl);
          else finishWithUrl(null);
        })
      : resolveRemoteWithCache();

    promise.catch(() => {
      if (!cancelled) {
        if (media.previewUrl && /^https?:\/\//i.test(media.previewUrl)) {
          finishWithUrl(media.previewUrl);
        } else {
          finishWithUrl(null);
        }
      }
    });

    return () => {
      cancelled = true;
      if (createdObjectUrl) {
        URL.revokeObjectURL(createdObjectUrl);
      }
    };
  }, [media.id, media.status, IS_DEMO_MODE ? media.previewUrl : Boolean(media.previewUrl)]);

  const refreshPreview = async () => {
    if (IS_DEMO_MODE || renewed.current) { setStatus('unavailable'); return; }
    renewed.current = true;
    if (typeof caches !== 'undefined') {
      void caches
        .open(IMAGE_CACHE_NAME)
        .then((c) => c.delete(`https://fb-marketing-pro.local/media-cache/${encodeURIComponent(media.id)}`))
        .catch(() => {});
    }
    try { const result = await MediaService.signed(media.id); if (result.url === resolvedUrl) { setStatus('unavailable'); return; } setResolvedUrl(result.url); setStatus('ready'); }
    catch { setStatus('unavailable'); }
  };

  if (status === 'loading') {
    return (
      <div className="w-full h-full flex items-center justify-center bg-slate-100 text-slate-400 text-[11px]">
        Đang tải...
      </div>
    );
  }

  if (status === 'unavailable' || !resolvedUrl) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center bg-amber-50 text-amber-800 p-2 text-center">
        <span className="material-symbols-outlined text-[20px]">broken_image</span>
        <span className="text-[10px] font-semibold leading-tight mt-0.5">
          Tệp không còn khả dụng
        </span>
      </div>
    );
  }

  if (media.mediaType === 'VIDEO') {
    return (
      <video
        src={resolvedUrl}
        controls
        className={className}
        preload="metadata"
        onError={() => void refreshPreview()}
      />
    );
  }

  return (
    <img
      src={resolvedUrl}
      alt={media.originalName}
      className={className}
      onError={() => void refreshPreview()}
    />
  );
};
