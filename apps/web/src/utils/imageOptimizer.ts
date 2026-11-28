const MAX_DIMENSION = 1920;
const MIN_OPTIMIZE_BYTES = 350 * 1024;

function replaceExtension(filename: string, ext: string): string {
  const base = filename.replace(/\.[^/.]+$/, '');
  return `${base || 'image'}.${ext}`;
}

function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), mime, quality);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Downscales and compresses heavy PNG/JPEG images before uploading to Storage
 * so multi-image posts consume a fraction of Supabase Storage Egress while
 * keeping sharp HD quality (<= 1920px). Returns the original file on fallback.
 */
export async function optimizeImageForUpload(file: File): Promise<File> {
  if (
    typeof document === 'undefined' ||
    typeof URL === 'undefined' ||
    !file.type.startsWith('image/') ||
    file.type === 'image/gif' ||
    file.size <= MIN_OPTIMIZE_BYTES
  ) {
    return file;
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image decode failed'));
      el.src = objectUrl;
    });

    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    if (!width || !height) return file;

    const scale = Math.min(1, MAX_DIMENSION / Math.max(width, height));
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(img, 0, 0, targetW, targetH);

    let candidate = await canvasToBlob(canvas, 'image/webp', 0.85);
    if (!candidate || candidate.type !== 'image/webp') {
      candidate = await canvasToBlob(canvas, 'image/jpeg', 0.86);
    }
    if (!candidate || !['image/webp', 'image/jpeg'].includes(candidate.type)) {
      return file;
    }
    if (candidate.size >= file.size * 0.9) {
      return file;
    }

    const ext = candidate.type === 'image/webp' ? 'webp' : 'jpg';
    return new File([candidate], replaceExtension(file.name, ext), {
      type: candidate.type,
      lastModified: file.lastModified,
    });
  } catch {
    return file;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
