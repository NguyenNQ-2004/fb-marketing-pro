import React, { useEffect, useState } from 'react';

interface AvatarImageProps {
  src: string | null | undefined;
  alt: string;
  className?: string;
  fallback: React.ReactNode;
}

/**
 * Renders a Facebook profile or group avatar cleanly with `no-referrer` and graceful fallback
 * back to initials/icons whenever the CDN URL is absent or expires.
 */
export const AvatarImage: React.FC<AvatarImageProps> = ({
  src,
  alt,
  className = 'w-10 h-10 rounded-xl object-cover border border-slate-200 shrink-0',
  fallback,
}) => {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
    return <>{fallback}</>;
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
};
