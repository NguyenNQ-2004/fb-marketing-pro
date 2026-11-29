declare const __LATEST_EXTENSION_VERSION__: string | undefined;

export const LATEST_EXTENSION_VERSION =
  typeof __LATEST_EXTENSION_VERSION__ === 'string' && __LATEST_EXTENSION_VERSION__.trim()
    ? __LATEST_EXTENSION_VERSION__.trim()
    : '1.8.0';

export const EXTENSION_DOWNLOAD_FILENAME = `FB-POST-PRO-Extension-${LATEST_EXTENSION_VERSION}.zip`;
export const EXTENSION_DOWNLOAD_HREF = `/downloads/${EXTENSION_DOWNLOAD_FILENAME}`;

export const EXTENSION_RELEASE_HIGHLIGHTS = [
  'Tự động chuyển mọi ảnh WebP/PNG nặng sang JPG chuẩn Facebook — hết lỗi "Không thể tải file của bạn lên: ...webp" và chèn nhiều ảnh ổn định hơn.',
  'Tự động đóng tab nhóm bị chặn/chưa tham gia và bỏ qua chạy tiếp mượt mà (chỉ giữ tab mở khi có cảnh báo spam/xác minh tài khoản).',
  'Tự động DỪNG TOÀN BỘ hàng chờ, tắt lặp và khóa an toàn khi Facebook báo spam hoặc hạn chế để bảo vệ nick.',
  'Cache ảnh/video trên máy theo ID và tối ưu heartbeat 3 phút/lần giúp tiết kiệm tối đa băng thông Supabase.',
];

/**
 * Compares dotted numeric extension version strings (e.g. "1.7.4" vs "1.7.5").
 * Returns -1 when `installed < target`, 0 when equal, 1 when `installed > target`.
 */
export function compareExtensionVersions(
  installed: string | null | undefined,
  target: string = LATEST_EXTENSION_VERSION
): number {
  const parse = (v: string | null | undefined) =>
    (v ?? '')
      .trim()
      .split('.')
      .map((part) => Number.parseInt(part.replace(/\D.*$/, ''), 10) || 0);

  const a = parse(installed);
  const b = parse(target);
  const len = Math.max(a.length, b.length, 3);
  for (let i = 0; i < len; i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff < 0 ? -1 : 1;
  }
  return 0;
}
