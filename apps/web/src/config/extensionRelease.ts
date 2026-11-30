declare const __LATEST_EXTENSION_VERSION__: string | undefined;

export const LATEST_EXTENSION_VERSION =
  typeof __LATEST_EXTENSION_VERSION__ === 'string' && __LATEST_EXTENSION_VERSION__.trim()
    ? __LATEST_EXTENSION_VERSION__.trim()
    : '1.9.3';

export const MIN_COMPATIBLE_EXTENSION_VERSION = '1.8.0';

export const EXTENSION_DOWNLOAD_FILENAME = `FB-POST-PRO-Extension-${LATEST_EXTENSION_VERSION}.zip`;
export const EXTENSION_DOWNLOAD_HREF = `/downloads/${EXTENSION_DOWNLOAD_FILENAME}`;

export const EXTENSION_RELEASE_HIGHLIGHTS = [
  'Chế độ Chống spam: xoay vòng bài viết, tự đổi mã hash & tên ảnh cho mỗi nhóm, giãn cách ngẫu nhiên và fix lỗi "Không thể tải file của bạn lên".',
  'Lưu ảnh/video trực tiếp trên trình duyệt & đồng bộ thẳng sang Extension để đăng hàng loạt 0 đồng băng thông tải lại.',
  'Debounce lưu nháp thông minh, đồng bộ tác vụ siêu nhẹ và tự động khôi phục phiên kết nối nếu token hết hạn.',
  'Hỗ trợ Remote Config: tự cập nhật mẫu nhận diện nút & lỗi Facebook từ máy chủ mà không cần cài lại Extension.',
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
