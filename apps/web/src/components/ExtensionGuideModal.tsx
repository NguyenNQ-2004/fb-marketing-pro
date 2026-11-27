import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { IS_DEMO_MODE, IS_DEV_OR_DEMO } from '../config/demoConfig';
import { useApp } from '../state/AppContext';

interface ExtensionGuideModalProps {
  open: boolean;
  onClose: () => void;
}

export const ExtensionGuideModal: React.FC<ExtensionGuideModalProps> = ({ open, onClose }) => {
  const { connectExtensionDevice, addToast } = useApp();
  const [deviceName, setDeviceName] = useState('');
  const [pairingCode, setPairingCode] = useState('');

  useEffect(() => {
    if (!open) {
      setDeviceName(''); setPairingCode('');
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
    if (!IS_DEMO_MODE) { setPairingCode(String((res.data as any)?.pairingCode ?? '')); return; }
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
          <ol className="space-y-2.5 text-xs text-slate-700 list-decimal pl-5 leading-relaxed">
            <li>
              Cài đặt tiện ích mở rộng <strong>FB POST PRO Companion</strong> trên trình duyệt Chrome.
            </li>
            <li>
              Ghép nối tài khoản FB POST PRO để nhận tác vụ; đăng nhập Facebook trong cùng hồ sơ Chrome.
            </li>
            <li>
              Với mỗi lượt: chọn Đăng tự động lượt này trong popup hoặc đăng thủ công, kiểm tra bài rồi bấm{' '}
              <strong>Xác nhận kết quả</strong> trên Popup.
            </li>
          </ol>

          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600">
            <strong>Cam kết phạm vi hợp lệ:</strong> Extension không đọc cookie Facebook, không lấy
            token ngầm hoặc né checkpoint. Đăng tự động chỉ chạy sau khi bạn chọn lượt và cấp quyền.
          </div>

          {!IS_DEMO_MODE && <div className="rounded-lg border border-slate-200 p-3 text-xs"><button className="rounded-lg bg-blue-600 px-3 py-2 text-white" type="button" onClick={() => void handleAddDemoDevice({ preventDefault() {} } as React.FormEvent)}>Tạo mã ghép nối dùng một lần</button>{pairingCode && <p className="mt-2 break-all">Mở Extension và dán mã (hết hạn sau 5 phút): <code>{pairingCode}</code></p>}</div>}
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
                Cài từ apps/extension/dist bằng Chrome Load unpacked sau khi build.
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
