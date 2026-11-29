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
 * Downscales and converts images to Facebook-compatible JPEG (`.jpg`) before
 * uploading so `.webp` rejections never happen and heavy PNG/JPEG uploads use
 * a fraction of Supabase Storage bandwidth while staying sharp (<= 1920px).
 */
export async function optimizeImageForUpload(file: File): Promise<File> {
  const lowerName = file.name.toLowerCase();
  const isWebp = file.type === 'image/webp' || lowerName.endsWith('.webp');

  if (
    typeof document === 'undefined' ||
    typeof URL === 'undefined' ||
    !file.type.startsWith('image/') ||
    file.type === 'image/gif' ||
    (!isWebp && file.size <= MIN_OPTIMIZE_BYTES)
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

    // Fill white background before drawing so PNG/WebP transparency renders cleanly as JPEG.
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const candidate = await canvasToBlob(canvas, 'image/jpeg', isWebp ? 0.9 : 0.86);
    if (!candidate || candidate.type !== 'image/jpeg') {
      return file;
    }
    if (!isWebp && candidate.size >= file.size * 0.92) {
      return file;
    }

    return new File([candidate], replaceExtension(file.name, 'jpg'), {
      type: 'image/jpeg',
      lastModified: file.lastModified,
    });
  } catch {
    return file;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
