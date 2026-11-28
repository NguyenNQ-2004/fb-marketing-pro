import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { IS_DEMO_MODE, IS_DEV_OR_DEMO } from '../config/demoConfig';
import {
  EXTENSION_DOWNLOAD_FILENAME,
  EXTENSION_DOWNLOAD_HREF,
  EXTENSION_RELEASE_HIGHLIGHTS,
  LATEST_EXTENSION_VERSION,
} from '../config/extensionRelease';
import { useApp } from '../state/AppContext';

interface ExtensionGuideModalProps {
  open: boolean;
  onClose: () => void;
  installedVersion?: string | null;
  needsUpdate?: boolean;
}

export const ExtensionGuideModal: React.FC<ExtensionGuideModalProps> = ({
  open,
  onClose,
  installedVersion = null,
  needsUpdate = false,
}) => {
  const { connectExtensionDevice, addToast } = useApp();
  const [deviceName, setDeviceName] = useState('');

  useEffect(() => {
    if (!open) {
      setDeviceName('');
      return;
    }
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleAddDemoDevice = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await connectExtensionDevice(deviceName);
    if (!res.ok) {
      addToast('error', 'Không thể thêm thiết bị', res.error);
      return;
    }
    addToast('success', 'Đã đăng ký thiết bị Extension (DEMO)', res.data?.deviceName);
    onClose();
  };

  return (
    <>

    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/45 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ext-guide-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg bg-white rounded-xl shadow-2xl border border-slate-200 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 bg-slate-50 border-b border-slate-100 flex items-center justify-between">
          <div>
            <h3 id="ext-guide-title" className="text-sm font-bold text-slate-900">
              Hướng dẫn kết nối Chrome Extension (Companion)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Hỗ trợ đăng nhóm qua trình duyệt, sao chép nội dung và kiểm tra kết quả.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-200/70"
          >
            <span className="material-symbols-outlined text-[18px]">close</span>
          </button>
        </div>

        <div className="p-5 space-y-4">
          {!IS_DEMO_MODE && (
            <div
              className={`rounded-xl border p-3.5 space-y-2.5 ${
                needsUpdate
                  ? 'border-rose-200 bg-rose-50/80'
                  : 'border-blue-200 bg-blue-50/60'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-bold text-slate-900">
                    {needsUpdate
                      ? `Có bản Extension mới v${LATEST_EXTENSION_VERSION} (hiện tại: v${installedVersion})`
                      : `FB POST PRO Companion v${LATEST_EXTENSION_VERSION}`}
                  </p>
                  <p className="text-[11px] text-slate-600 mt-0.5">
                    {installedVersion && !needsUpdate
                      ? `Trình duyệt đang chạy đúng bản mới nhất (v${installedVersion}).`
                      : 'Tải file ZIP về máy, giải nén đè vào thư mục extension cũ rồi bấm Tải lại (Reload) trong chrome://extensions.'}
                  </p>
                </div>
                <a
                  href={EXTENSION_DOWNLOAD_HREF}
                  download={EXTENSION_DOWNLOAD_FILENAME}
                  className={`h-9 px-3.5 rounded-lg text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-xs shrink-0 ${
                    needsUpdate
                      ? 'bg-rose-600 hover:bg-rose-700'
                      : 'bg-blue-600 hover:bg-blue-700'
                  }`}
                >
                  <span className="material-symbols-outlined text-[17px]">download</span>
                  Tải Extension v{LATEST_EXTENSION_VERSION} (.zip)
                </a>
              </div>
              <ul className="text-[11px] text-slate-700 space-y-1 list-disc pl-4">
                {EXTENSION_RELEASE_HIGHLIGHTS.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          )}

          <ol className="space-y-2.5 text-xs text-slate-700 list-decimal pl-5 leading-relaxed">
            <li>
              Tải và giải nén <strong>{EXTENSION_DOWNLOAD_FILENAME}</strong>, mở{' '}
              <code className="px-1 py-0.5 rounded bg-slate-100 font-mono text-[11px]">chrome://extensions</code>, bật{' '}
              <strong>Chế độ dành cho nhà phát triển</strong> → <strong>Tải tiện ích đã giải nén</strong> (hoặc giải nén đè vào thư mục cũ rồi bấm <strong>Tải lại / Reload</strong>).
            </li>
            <li>
              Đăng nhập FB POST PRO trên web rồi mở biểu tượng extension để tự kết nối; đăng nhập Facebook trong cùng hồ sơ Chrome và bấm <strong>Cho phép đọc Facebook</strong>.
            </li>
            <li>
              Chạy từ màn hình <strong>Đăng bài</strong> (hỗ trợ tạm dừng, tiếp tục, lặp lại vòng mới) hoặc popup extension, sau đó xác nhận kết quả thực tế.
            </li>
          </ol>

          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600">
            <strong>Cam kết phạm vi hợp lệ:</strong> Extension chỉ dùng phiên Facebook bạn đang đăng nhập trong Chrome; không thu thập mật khẩu hay cookie phiên lên server.
          </div>

          {IS_DEMO_MODE && (
            <form onSubmit={handleAddDemoDevice} className="pt-2 border-t border-slate-100 space-y-3">
              <label className="block text-xs font-semibold text-slate-700">
                Thêm nhanh thiết bị mô phỏng (DEMO)
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={deviceName}
                  onChange={(e) => setDeviceName(e.target.value)}
                  required
                  placeholder="Ví dụ: Chrome — Máy làm việc tại nhà"
                  className="flex-1 h-9 px-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/25"
                />
                <button
                  type="submit"
                  className="h-9 px-3.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shrink-0"
                >
                  Kết nối (DEMO)
                </button>
              </div>
            </form>
          )}

          <div className="flex items-center justify-between pt-2">
            {IS_DEV_OR_DEMO ? (
              <Link
                to="/extension-preview"
                onClick={onClose}
                className="text-xs font-semibold text-blue-600 hover:underline inline-flex items-center gap-1"
              >
                Mở màn hình xem trước Popup Extension
                <span className="material-symbols-outlined text-[15px]">arrow_forward</span>
              </Link>
            ) : (
              <span className="text-xs text-slate-500">
                Giải nén file vừa tải và chọn Load unpacked / Tải lại trong chrome://extensions.
              </span>
            )}
            <button
              type="button"
              onClick={onClose}
              className="h-8 px-3 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700"
            >
              Đóng
            </button>
          </div>
        </div>
      </div>
    </div></>
  );
};
