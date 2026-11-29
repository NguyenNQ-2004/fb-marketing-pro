import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { IS_DEMO_MODE } from '../config/demoConfig';
import { DEMO_ACCOUNTS } from '../data/mockData';
import { useApp } from '../state/AppContext';
import type { User } from '../types/domain';

export type AuthModalMode = 'login' | 'register' | 'forgot-password';

interface AuthModalProps {
  open: boolean;
  initialMode?: AuthModalMode;
  reason?: string | null;
  onClose: () => void;
  onSuccess?: (user: User) => void;
}

export const AuthModal: React.FC<AuthModalProps> = ({
  open,
  initialMode = 'login',
  reason = null,
  onClose,
  onSuccess,
}) => {
  const { login, loginAsDemoUser, register, forgotPassword, addToast } = useApp();
  const [mode, setMode] = useState<AuthModalMode>(initialMode);
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forgotMessage, setForgotMessage] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setMode(initialMode);
      setError(null);
      setForgotMessage(null);
    } else {
      setPassword('');
      setConfirmPassword('');
      setShowPassword(false);
      setError(null);
      setForgotMessage(null);
    }
  }, [open, initialMode]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, submitting, onClose]);

  if (!open) return null;

  const switchMode = (nextMode: AuthModalMode) => {
    setMode(nextMode);
    setError(null);
    setForgotMessage(null);
    setPassword('');
    setConfirmPassword('');
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await login({ email, password, rememberMe });
      if (!res.ok || !res.data) {
        setError(res.error ?? 'Đăng nhập thất bại.');
        return;
      }
      addToast(
        'success',
        IS_DEMO_MODE ? 'Đăng nhập thành công (DEMO)' : 'Đăng nhập thành công',
        `Xin chào ${res.data.displayName}.`
      );
      onSuccess?.(res.data);
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    if (password !== confirmPassword) {
      setError('Mật khẩu xác nhận không khớp.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await register({ displayName, email, password });
      if (!res.ok || !res.data) {
        setError(res.error ?? 'Đăng ký thất bại.');
        return;
      }
      addToast(
        'success',
        IS_DEMO_MODE ? 'Tạo tài khoản DEMO thành công' : 'Đã tạo tài khoản',
        'Tài khoản đã sẵn sàng sử dụng ngay.'
      );
      onSuccess?.(res.data);
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await forgotPassword({ email });
      if (!res.ok || !res.data) {
        setError(res.error ?? 'Không thể gửi yêu cầu khôi phục.');
        return;
      }
      setForgotMessage(
        IS_DEMO_MODE && res.data.resetTokenPreview
          ? `Mã khôi phục DEMO: ${res.data.resetTokenPreview}`
          : 'Nếu email hợp lệ, hướng dẫn đặt lại mật khẩu đã được gửi tới hộp thư của bạn.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuickDemo = async (userId: string) => {
    if (!IS_DEMO_MODE || submitting) return;
    setSubmitting(true);
    try {
      const res = await loginAsDemoUser(userId);
      if (!res.ok || !res.data) {
        setError(res.error ?? 'Không thể đăng nhập tài khoản DEMO.');
        return;
      }
      addToast('success', 'Đã vào phiên DEMO', `Đang dùng tài khoản ${res.data.displayName}.`);
      onSuccess?.(res.data);
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-900/55 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
      onClick={() => !submitting && onClose()}
    >
      <div
        className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 bg-slate-50/90 border-b border-slate-100 flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0 shadow-xs">
              <span className="material-symbols-outlined text-[19px]">send</span>
            </div>
            <div>
              <h2 id="auth-modal-title" className="text-sm font-bold text-slate-900">
                {mode === 'login' && 'Đăng nhập FB POST PRO'}
                {mode === 'register' && 'Tạo tài khoản mới'}
                {mode === 'forgot-password' && 'Khôi phục mật khẩu'}
              </h2>
              <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                {reason || 'Đăng nhập để sử dụng đầy đủ công cụ đăng bài & quản lý nhóm.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Đóng cửa sổ đăng nhập"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-200/60"
          >
            <span className="material-symbols-outlined text-[18px]">close</span>
          </button>
        </div>

        <div className="p-6 space-y-4">
          {mode !== 'forgot-password' && (
            <div className="grid grid-cols-2 p-1 rounded-xl bg-slate-100 border border-slate-200/70">
              <button
                type="button"
                onClick={() => switchMode('login')}
                className={`h-8 rounded-lg text-xs font-semibold transition-all ${
                  mode === 'login'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Đăng nhập
              </button>
              <button
                type="button"
                onClick={() => switchMode('register')}
                className={`h-8 rounded-lg text-xs font-semibold transition-all ${
                  mode === 'register'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Đăng ký miễn phí
              </button>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium flex items-start gap-2"
            >
              <span className="material-symbols-outlined text-[16px] shrink-0 mt-0.5">error</span>
              <span>{error}</span>
            </div>
          )}

          {forgotMessage && (
            <div
              role="status"
              className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium"
            >
              {forgotMessage}
            </div>
          )}

          {mode === 'login' && (
            <form onSubmit={handleLogin} className="space-y-3.5">
              <div>
                <label htmlFor="modal-login-email" className="block text-xs font-semibold text-slate-700 mb-1">
                  Địa chỉ email
                </label>
                <input
                  id="modal-login-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  autoFocus
                  autoComplete="email"
                  placeholder="name@company.com"
                  className="w-full h-10 px-3.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/25 focus:border-blue-500"
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label htmlFor="modal-login-password" className="text-xs font-semibold text-slate-700">
                    Mật khẩu
                  </label>
                  <button
                    type="button"
                    onClick={() => switchMode('forgot-password')}
                    className="text-xs font-medium text-blue-600 hover:underline"
                  >
                    Quên mật khẩu?
                  </button>
                </div>
                <div className="relative">
                  <input
                    id="modal-login-password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    autoComplete="current-password"
                    placeholder="Nhập mật khẩu"
                    className="w-full h-10 pl-3.5 pr-10 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/25 focus:border-blue-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((s) => !s)}
                    aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  >
                    <span className="material-symbols-outlined text-[18px]">
                      {showPassword ? 'visibility_off' : 'visibility'}
                    </span>
                  </button>
                </div>
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                <span>Ghi nhớ phiên đăng nhập trên trình duyệt này</span>
              </label>
              <button
                type="submit"
                disabled={submitting}
                className="w-full h-10 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white text-sm font-semibold transition-colors shadow-xs"
              >
                {submitting ? 'Đang đăng nhập...' : 'Đăng nhập'}
              </button>
            </form>
          )}

          {mode === 'register' && (
            <form onSubmit={handleRegister} className="space-y-3">
              <div>
                <label htmlFor="modal-reg-name" className="block text-xs font-semibold text-slate-700 mb-1">
                  Tên hiển thị
                </label>
                <input
                  id="modal-reg-name"
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  required
                  autoFocus
                  placeholder="Nguyễn Văn A"
                  className="w-full h-10 px-3.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/25 focus:border-blue-500"
                />
              </div>
              <div>
                <label htmlFor="modal-reg-email" className="block text-xs font-semibold text-slate-700 mb-1">
                  Email
                </label>
                <input
                  id="modal-reg-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  placeholder="ban@domain.com"
                  className="w-full h-10 px-3.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/25 focus:border-blue-500"
                />
              </div>
              <div>
                <label htmlFor="modal-reg-pass" className="block text-xs font-semibold text-slate-700 mb-1">
                  Mật khẩu (tối thiểu 8 ký tự)
                </label>
                <input
                  id="modal-reg-pass"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  minLength={8}
                  autoComplete="new-password"
                  placeholder="Tối thiểu 8 ký tự"
                  className="w-full h-10 px-3.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/25 focus:border-blue-500"
                />
              </div>
              <div>
                <label htmlFor="modal-reg-confirm" className="block text-xs font-semibold text-slate-700 mb-1">
                  Xác nhận mật khẩu
                </label>
                <input
                  id="modal-reg-confirm"
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  required
                  minLength={8}
                  autoComplete="new-password"
                  placeholder="Nhập lại mật khẩu"
                  className="w-full h-10 px-3.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/25 focus:border-blue-500"
                />
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="w-full h-10 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white text-sm font-semibold transition-colors shadow-xs"
              >
                {submitting ? 'Đang tạo tài khoản...' : 'Tạo tài khoản & Bắt đầu'}
              </button>
            </form>
          )}

          {mode === 'forgot-password' && (
            <form onSubmit={handleForgot} className="space-y-3.5">
              <div>
                <label htmlFor="modal-forgot-email" className="block text-xs font-semibold text-slate-700 mb-1">
                  Email đã đăng ký
                </label>
                <input
                  id="modal-forgot-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  autoFocus
                  placeholder="name@company.com"
                  className="w-full h-10 px-3.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/25 focus:border-blue-500"
                />
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="w-full h-10 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white text-sm font-semibold transition-colors"
              >
                {submitting ? 'Đang gửi yêu cầu...' : 'Gửi hướng dẫn khôi phục'}
              </button>
              <div className="text-center">
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="text-xs font-semibold text-blue-600 hover:underline"
                >
                  Quay lại đăng nhập
                </button>
              </div>
            </form>
          )}

          {IS_DEMO_MODE && mode === 'login' && (
            <div className="pt-3 border-t border-slate-100 space-y-2">
              <p className="text-[11px] font-semibold text-slate-500">Đăng nhập nhanh DEMO:</p>
              <div className="grid grid-cols-1 gap-1.5">
                {DEMO_ACCOUNTS.map((acc) => (
                  <button
                    key={acc.userId}
                    type="button"
                    onClick={() => void handleQuickDemo(acc.userId)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-left text-xs flex items-center justify-between"
                  >
                    <span className="font-semibold text-slate-800">{acc.label}</span>
                    <span className="text-[10px] font-bold text-blue-600">{acc.role}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <p className="text-[11px] text-slate-400 text-center pt-1">
            Tài khoản quản lý FB POST PRO · Không yêu cầu mật khẩu Facebook.{' '}
            <Link to="/login" onClick={onClose} className="text-slate-500 hover:underline">
              Mở trang riêng
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
};
