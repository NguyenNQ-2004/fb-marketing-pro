import React from 'react';
import { BrowserRouter, HashRouter, Link, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { LayoutShell } from './components/LayoutShell';
import { ToastContainer } from './components/ToastContainer';
import { AccountsPage } from './pages/AccountsPage';
import { AdminPage } from './pages/AdminPage';
import { AuthPage } from './pages/AuthPage';
import { DashboardPage } from './pages/DashboardPage';
import { ExtensionPopupPage } from './pages/ExtensionPopupPage';
import { PostComposerPage } from './pages/PostComposerPage';
import { PricingPage } from './pages/PricingPage';
import { IS_DESKTOP_APP, IS_DEV_OR_DEMO, IS_DEMO_MODE } from './config/demoConfig';
import { apiClient } from './services/apiClient';
import { AppProvider, useApp } from './state/AppContext';
import { AuthModalProvider, useAuthModal } from './state/AuthModalContext';
import { useExtensionAutoConnect } from './services/useExtensionAutoConnect';

const RequireAuthRedirect: React.FC<{ reason: string; redirectTo?: string }> = ({
  reason,
  redirectTo,
}) => {
  const { openAuthModal } = useAuthModal();
  const location = useLocation();
  const target = redirectTo ?? location.pathname;

  React.useEffect(() => {
    openAuthModal({ mode: 'login', redirectTo: target, reason });
  }, [openAuthModal, reason, target]);

  return <Navigate to="/" replace />;
};

const AuthGuard: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { currentUser } = useApp();
  if (!currentUser) {
    return <RequireAuthRedirect reason="Đăng nhập để sử dụng đầy đủ công cụ FB POST PRO." />;
  }
  return <LayoutShell>{children}</LayoutShell>;
};

const AdminGuard: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { currentUser } = useApp();
  if (!currentUser) {
    return <RequireAuthRedirect reason="Đăng nhập tài khoản Quản trị viên để tiếp tục." />;
  }
  if (currentUser.role !== 'ADMIN') {
    return (
      <LayoutShell>
        <div className="max-w-lg mx-auto my-12 bg-white rounded-2xl border border-slate-200 p-8 text-center shadow-xs">
          <div className="w-12 h-12 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto mb-4">
            <span className="material-symbols-outlined text-[28px]">gpp_bad</span>
          </div>
          <h1 className="text-lg font-bold text-slate-900">Không có quyền truy cập</h1>
          <p className="text-sm text-slate-600 mt-2 leading-relaxed">
            Khu vực Quản trị hệ thống chỉ dành cho tài khoản có vai trò Quản trị viên (ADMIN).
          </p>
          <div className="mt-6 flex items-center justify-center gap-3">
            <Link
              to="/post"
              className="h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
            >
              Về trang Đăng bài
            </Link>
            <Link
              to="/dashboard"
              className="h-9 px-4 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5"
            >
              Xem Tổng quan
            </Link>
          </div>
        </div>
      </LayoutShell>
    );
  }
  return <LayoutShell>{children}</LayoutShell>;
};

const GuestOnly: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { currentUser } = useApp();
  if (currentUser) {
    return <Navigate to={currentUser.role === 'ADMIN' ? '/admin' : '/post'} replace />;
  }
  return <>{children}</>;
};

const AppRoutes: React.FC = () => {
  const {
    connectionLoading, connectionError, networkPending, retryConnection,
    currentUser,
    toasts,
    dismissToast,
    schemaMigrationNotice,
    dismissSchemaMigrationNotice, addToast,
  } = useApp();

  useExtensionAutoConnect(currentUser, connectionLoading);
  React.useEffect(() => {
    const token = new URLSearchParams(location.hash.slice(1)).get('verify');
    if (!IS_DEMO_MODE && token) {
      history.replaceState(null, '', location.pathname + location.search);
      void apiClient.request('/auth/verify-email', 'POST', { token }).then(() => addToast('success', 'Email đã được xác minh')).catch(error => addToast('error', 'Không thể xác minh email', error.message));
    }
  }, []);

  if (connectionLoading) return <div role="status" className="p-8 text-center text-slate-600">Đang kết nối...</div>;

  return (
    <>
      {connectionError && <div role="alert" className="bg-amber-50 p-3 text-sm text-amber-900">{connectionError} <button type="button" onClick={() => void retryConnection().catch(() => {})}>Thử lại</button></div>}
      {networkPending && <div role="status" className="fixed bottom-3 right-3 z-50 rounded-lg bg-slate-900 px-3 py-2 text-xs text-white">Đang lưu...</div>}
      {schemaMigrationNotice && (
        <div
          role="status"
          className="bg-amber-50 border-b border-amber-200 px-4 py-2.5 text-xs text-amber-900 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2 max-w-[1440px] mx-auto w-full justify-between">
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined text-[16px] text-amber-600 shrink-0">
                info
              </span>
              <span>{schemaMigrationNotice}</span>
            </div>
            <button
              type="button"
              onClick={dismissSchemaMigrationNotice}
              className="px-2.5 py-1 rounded-md border border-amber-300 bg-white hover:bg-amber-100 text-[11px] font-semibold text-amber-900 shrink-0"
            >
              Đã hiểu
            </button>
          </div>
        </div>
      )}

      <div inert={networkPending || undefined}><Routes>
        <Route path="/extension-connect" element={<div className="p-8 text-center space-y-4"><h1 className="font-bold">Kết nối FB POST PRO Companion</h1><p>{currentUser ? 'Đang tự kết nối extension với tài khoản web của bạn…' : 'Đăng nhập web rồi mở lại extension để tự kết nối.'}</p><Link to={currentUser ? '/accounts' : '/login'} className="text-blue-600">{currentUser ? 'Về Tài khoản' : 'Đăng nhập FB POST PRO'}</Link></div>} />
        {/* Main Composer Screen (public showcase; login modal opens when using tools) */}
        <Route
          path="/"
          element={
            <LayoutShell>
              <PostComposerPage />
            </LayoutShell>
          }
        />

        {/* Public Auth Routes */}
        <Route
          path="/login"
          element={
            <GuestOnly>
              <AuthPage mode="login" />
            </GuestOnly>
          }
        />
        <Route
          path="/register"
          element={
            <GuestOnly>
              <AuthPage mode="register" />
            </GuestOnly>
          }
        />
        <Route
          path="/forgot-password"
          element={
            <GuestOnly>
              <AuthPage mode="forgot-password" />
            </GuestOnly>
          }
        />
        <Route
          path="/reset-password"
          element={
            <GuestOnly>
              <AuthPage mode="reset-password" />
            </GuestOnly>
          }
        />

        {/* Public & Authenticated Tool Routes */}
        <Route
          path="/post"
          element={
            <LayoutShell>
              <PostComposerPage />
            </LayoutShell>
          }
        />
        <Route
          path="/dashboard"
          element={
            <AuthGuard>
              <DashboardPage />
            </AuthGuard>
          }
        />
        <Route
          path="/accounts"
          element={
            <AuthGuard>
              <AccountsPage />
            </AuthGuard>
          }
        />
        <Route
          path="/pricing"
          element={
            <AuthGuard>
              <PricingPage />
            </AuthGuard>
          }
        />
        <Route
          path="/extension-preview"
          element={
            IS_DEV_OR_DEMO ? (
              <AuthGuard>
                <ExtensionPopupPage />
              </AuthGuard>
            ) : (
              <Navigate to="/post" replace />
            )
          }
        />

        {/* Admin-Only Route */}
        <Route
          path="/admin"
          element={
            <AdminGuard>
              <AdminPage />
            </AdminGuard>
          }
        />

        {/* Catch-all fallback */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes></div>

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </>
  );
};

export default function App() {
  const Router = IS_DESKTOP_APP ? HashRouter : BrowserRouter;
  return (
    <Router>
      <AppProvider>
        <AuthModalProvider>
          <AppRoutes />
        </AuthModalProvider>
      </AppProvider>
    </Router>
  );
}
