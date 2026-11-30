import React, { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { IS_DEMO_MODE, IS_DESKTOP_APP, IS_DEV_OR_DEMO } from '../config/demoConfig';
import {
  compareExtensionVersions,
  EXTENSION_DOWNLOAD_FILENAME,
  EXTENSION_DOWNLOAD_HREF,
  LATEST_EXTENSION_VERSION,
  MIN_COMPATIBLE_EXTENSION_VERSION,
} from '../config/extensionRelease';
import { getDesktopBridge, type DesktopUpdateState } from '../services/desktopBridge';
import { getExtensionSyncStatus, type ExtensionSyncStatus } from '../services/extensionBridge';
import { useApp } from '../state/AppContext';
import { useAuthModal } from '../state/AuthModalContext';
import { ChangePasswordModal } from './ChangePasswordModal';
import { ExtensionGuideModal } from './ExtensionGuideModal';

interface LayoutShellProps {
  children: React.ReactNode;
}

export const LayoutShell: React.FC<LayoutShellProps> = ({ children }) => {
  const { freeAccess, workspaceLoaded, currentUser, currentPlan, usageSummary, devices, logout, resetDemoData, addToast } =
    useApp();
  const { openAuthModal } = useAuthModal();
  const navigate = useNavigate();
  const location = useLocation();
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [changePasswordOpen, setChangePasswordOpen] = useState(false);
  const [extensionModalOpen, setExtensionModalOpen] = useState(false);
  const [liveExtStatus, setLiveExtStatus] = useState<ExtensionSyncStatus | null>(null);
  const [extCheckedOnce, setExtCheckedOnce] = useState(false);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [desktopUpdate, setDesktopUpdate] = useState<DesktopUpdateState | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!IS_DESKTOP_APP) return;
    const desktop = getDesktopBridge();
    if (!desktop) return;
    void desktop.getUpdateState().then(setDesktopUpdate).catch(() => {});
    return desktop.onEvent((evt) => {
      if (evt.type === 'update-state' && evt.updateState) {
        setDesktopUpdate(evt.updateState);
      }
    });
  }, []);

  const handleDesktopUpdateClick = async () => {
    const desktop = getDesktopBridge();
    if (!desktop) return;
    if (desktopUpdate?.status === 'downloaded') {
      await desktop.installUpdate();
      return;
    }
    if (desktopUpdate?.status === 'available') {
      await desktop.downloadUpdate();
      return;
    }
    const next = await desktop.checkForUpdates();
    setDesktopUpdate(next);
    if (next.status === 'not-available') {
      addToast('info', 'Kiểm tra cập nhật', next.message ?? 'Bạn đang dùng phiên bản mới nhất.');
    } else if (next.status === 'error') {
      addToast('warning', 'Không kiểm tra được cập nhật', next.message ?? undefined);
    }
  };

  const activeDevices = devices.filter(
    (d) => !d.revokedAt && (!d.tokenExpiresAt || new Date(d.tokenExpiresAt) > new Date())
  );
  const hasConnectedDevice = devices.some((d) => d.connectionStatus === 'CONNECTED');
  const isAdmin = currentUser?.role === 'ADMIN';

  useEffect(() => {
    if (IS_DEMO_MODE || IS_DESKTOP_APP || !currentUser?.id) {
      setLiveExtStatus(null);
      setExtCheckedOnce(false);
      return;
    }
    let cancelled = false;
    const probe = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void getExtensionSyncStatus(currentUser.id).then((status) => {
        if (cancelled) return;
        setLiveExtStatus(status);
        setExtCheckedOnce(true);
      });
    };
    probe();
    const timer = window.setInterval(probe, 60000);
    const onMessage = (event: MessageEvent) => {
      if (event.origin === window.location.origin && event.data?.type === 'FB_POST_PRO_SYNC_UPDATED') {
        probe();
      }
    };
    const onVisibility = () => {
      if (!document.hidden) probe();
    };
    window.addEventListener('message', onMessage);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener('message', onMessage);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [currentUser?.id]);

  // Any live Chrome extension older than 1.7.5 omits `extensionVersion` in `get-sync-status`,
  // so treat a responding extension without `extensionVersion` as outdated vs LATEST_EXTENSION_VERSION.
  const latestServerDeviceVersion =
    [...activeDevices]
      .sort((a, b) => new Date(b.lastSeenAt ?? 0).getTime() - new Date(a.lastSeenAt ?? 0).getTime())
      .find((d) => d.extensionVersion)?.extensionVersion ?? null;

  const installedExtensionVersion: string | null = liveExtStatus
    ? liveExtStatus.extensionVersion || latestServerDeviceVersion || '1.7.4'
    : latestServerDeviceVersion;

  const hasOptionalExtensionUpdate =
    !IS_DEMO_MODE &&
    Boolean(currentUser) &&
    Boolean(installedExtensionVersion) &&
    compareExtensionVersions(installedExtensionVersion, LATEST_EXTENSION_VERSION) < 0;

  const needsExtensionUpdate =
    !IS_DEMO_MODE &&
    Boolean(currentUser) &&
    Boolean(installedExtensionVersion) &&
    compareExtensionVersions(installedExtensionVersion, MIN_COMPATIBLE_EXTENSION_VERSION) < 0;

  const extensionMissing =
    !IS_DEMO_MODE &&
    Boolean(currentUser) &&
    extCheckedOnce &&
    liveExtStatus === null &&
    !hasConnectedDevice;

  useEffect(() => {
    setMobileMenuOpen(false);
    setUserMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setUserMenuOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setUserMenuOpen(false);
        setMobileMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, []);

  const isComposerRoute = location.pathname === '/' || location.pathname === '/post';

  const navItems = [
    { to: currentUser ? '/post' : '/', label: 'Đăng bài', icon: 'edit_square', composer: true },
    { to: '/dashboard', label: 'Tổng quan & Lịch', icon: 'calendar_month', composer: false },
    { to: '/accounts', label: IS_DESKTOP_APP ? 'Tài khoản & Proxy' : 'Tài khoản', icon: 'manage_accounts', composer: false },
    ...(!IS_DESKTOP_APP && !freeAccess && workspaceLoaded ? [{ to: '/pricing', label: 'Gói dịch vụ', icon: 'workspace_premium', composer: false }] : []),
    ...(!IS_DESKTOP_APP && isAdmin ? [{ to: '/admin', label: 'Quản trị', icon: 'admin_panel_settings', composer: false }] : []),
  ];

  const handleNavClick = (
    e: React.MouseEvent,
    item: { to: string; label: string; composer: boolean }
  ) => {
    if (!currentUser && !item.composer) {
      e.preventDefault();
      setMobileMenuOpen(false);
      openAuthModal({
        mode: 'login',
        redirectTo: item.to,
        reason: `Đăng nhập để mở mục "${item.label}".`,
      });
    }
  };

  const handleLogout = async () => {
    await logout();
    addToast('info', 'Đã đăng xuất', 'Phiên làm việc hiện tại đã được xóa.');
    navigate('/', { replace: true });
  };

  const initials = currentUser
    ? currentUser.displayName
        .split(' ')
        .filter(Boolean)
        .slice(-2)
        .map((w) => w[0]?.toUpperCase() ?? '')
        .join('')
    : 'U';

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Top Header */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-slate-200/80">
        <div className="max-w-[1440px] mx-auto px-4 lg:px-6 h-16 flex items-center justify-between gap-3">
          {/* Brand + Nav */}
          <div className="flex items-center gap-4 min-w-0">
            <Link to="/" className="flex items-center gap-2.5 shrink-0">
              <div className="w-9 h-9 rounded-lg bg-blue-600 text-white flex items-center justify-center shadow-xs">
                <span className="material-symbols-outlined text-[20px]">send</span>
              </div>
              <div className="leading-tight">
                <div className="flex items-center gap-1.5">
                  <span className="font-bold text-[15px] tracking-tight text-slate-900">
                    FB POST PRO
                  </span>
                  {IS_DEMO_MODE && (
                    <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold uppercase tracking-wide">
                      DEMO
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-500 hidden xl:block">
                  Quản lý nội dung &amp; lịch đăng
                </p>
              </div>
            </Link>

            <nav className="hidden lg:flex items-center gap-1" aria-label="Điều hướng chính">
              {navItems.map((item) => {
                const active = item.composer ? isComposerRoute : location.pathname === item.to;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    onClick={(e) => handleNavClick(e, item)}
                    className={() =>
                      `px-2.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-blue-50 text-blue-700'
                          : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                      }`
                    }
                  >
                    <span className="material-symbols-outlined text-[17px]">{item.icon}</span>
                    <span>{item.label}</span>
                  </NavLink>
                );
              })}
            </nav>
          </div>

          {/* Right controls */}
          <div className="flex items-center gap-2 shrink-0">
            {IS_DESKTOP_APP && (
              <button
                type="button"
                disabled={desktopUpdate?.status === 'checking' || desktopUpdate?.status === 'downloading'}
                onClick={() => void handleDesktopUpdateClick()}
                title={desktopUpdate?.message ?? 'Kiểm tra bản cập nhật mới từ GitHub Releases'}
                className={`h-8 px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                  desktopUpdate?.status === 'downloaded'
                    ? 'border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800'
                    : desktopUpdate?.status === 'available'
                    ? 'border-blue-300 bg-blue-50 hover:bg-blue-100 text-blue-700'
                    : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                }`}
              >
                <span className="material-symbols-outlined text-[16px]">
                  {desktopUpdate?.status === 'downloaded'
                    ? 'restart_alt'
                    : desktopUpdate?.status === 'downloading'
                    ? 'downloading'
                    : 'system_update_alt'}
                </span>
                <span>
                  {desktopUpdate?.status === 'downloaded'
                    ? `Cài bản v${desktopUpdate.availableVersion ?? ''} & Khởi động lại`
                    : desktopUpdate?.status === 'downloading'
                    ? `Đang tải (${desktopUpdate.percent ?? 0}%)`
                    : desktopUpdate?.status === 'available'
                    ? `Cập nhật v${desktopUpdate.availableVersion ?? ''}`
                    : desktopUpdate?.status === 'checking'
                    ? 'Đang kiểm tra...'
                    : `v${desktopUpdate?.currentVersion ?? '1.0.0'} · Cập nhật`}
                </span>
              </button>
            )}

            {!IS_DEMO_MODE && !IS_DESKTOP_APP && (
              <button
                type="button"
                onClick={() => setExtensionModalOpen(true)}
                title={
                  needsExtensionUpdate
                    ? `Cần cập nhật Extension tối thiểu v${MIN_COMPATIBLE_EXTENSION_VERSION} (bạn đang dùng v${installedExtensionVersion})`
                    : hasOptionalExtensionUpdate
                    ? `Có bản Extension tối ưu mới v${LATEST_EXTENSION_VERSION} (bản hiện tại v${installedExtensionVersion} vẫn dùng bình thường)`
                    : extensionMissing
                    ? `Tải Extension v${LATEST_EXTENSION_VERSION}`
                    : `Extension v${LATEST_EXTENSION_VERSION} (Tải hoặc xem hướng dẫn)`
                }
                className={`h-8 px-2.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                  needsExtensionUpdate || extensionMissing
                    ? 'border-rose-300 bg-rose-50/70 hover:bg-rose-100 text-rose-600'
                    : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                }`}
              >
                <span className="material-symbols-outlined text-[16px]">download</span>
                <span>v{LATEST_EXTENSION_VERSION}</span>
                {(needsExtensionUpdate || hasOptionalExtensionUpdate) && (
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      needsExtensionUpdate ? 'bg-rose-500 animate-pulse' : 'bg-blue-500'
                    }`}
                  />
                )}
              </button>
            )}

            {IS_DEV_OR_DEMO && (
              <Link
                to="/extension-preview"
                title="Xem trước giao diện Popup Extension (chế độ dev/preview)"
                className={`hidden md:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                  location.pathname === '/extension-preview'
                    ? 'bg-blue-50 border-blue-200 text-blue-700'
                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    hasConnectedDevice ? 'bg-emerald-500' : 'bg-slate-400'
                  }`}
                />
                <span>
                  Extension: {hasConnectedDevice ? 'Đã kết nối' : 'Chưa kết nối'}
                </span>
                <span className="text-[10px] text-slate-400 border-l border-slate-200 pl-1.5">
                  Preview
                </span>
              </Link>
            )}

            {/* Guest Login / Register Buttons */}
            {!currentUser && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => openAuthModal({ mode: 'register' })}
                  className="hidden sm:inline-flex h-8.5 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold items-center transition-colors"
                >
                  Đăng ký
                </button>
                <button
                  type="button"
                  onClick={() => openAuthModal({ mode: 'login' })}
                  className="h-8.5 px-3.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-xs transition-colors"
                >
                  <span className="material-symbols-outlined text-[16px]">login</span>
                  <span>Đăng nhập</span>
                </button>
              </div>
            )}

            {/* User Profile Dropdown */}
            {currentUser && !IS_DESKTOP_APP && (
              <div className="relative" ref={menuRef}>
                <button
                  type="button"
                  onClick={() => setUserMenuOpen((o) => !o)}
                  aria-expanded={userMenuOpen}
                  aria-haspopup="menu"
                  className="flex items-center gap-2.5 pl-1.5 pr-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 transition-colors"
                >
                  <div className="w-8 h-8 rounded-md bg-blue-600 text-white text-xs font-bold flex items-center justify-center">
                    {initials}
                  </div>
                  <div className="hidden sm:block text-left leading-tight max-w-[140px]">
                    <p className="text-xs font-semibold text-slate-900 truncate">
                      {currentUser.displayName}
                    </p>
                    <p className="text-[11px] text-slate-500 truncate">
                      {freeAccess
                        ? 'Miễn phí'
                        : !workspaceLoaded
                        ? 'Đang tải...'
                        : usageSummary.isActive && currentPlan
                        ? currentPlan.name
                        : 'Gói hết hạn / Chưa kích hoạt'}
                    </p>
                  </div>
                  <span className="material-symbols-outlined text-[18px] text-slate-400">
                    expand_more
                  </span>
                </button>

                {userMenuOpen && (
                  <div
                    role="menu"
                    className="absolute right-0 mt-2 w-64 bg-white rounded-xl shadow-xl border border-slate-200 py-2 z-50"
                  >
                    <div className="px-4 py-2.5 border-b border-slate-100">
                      <p className="text-xs font-bold text-slate-900 truncate">
                        {currentUser.displayName}
                      </p>
                      <p className="text-[11px] text-slate-500 truncate">{currentUser.email}</p>
                      <div className="mt-2 flex items-center gap-1.5">
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-semibold">
                          {isAdmin ? 'ADMIN' : 'CUSTOMER'}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                            usageSummary.isActive
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-rose-50 text-rose-700'
                          }`}
                        >
                          {freeAccess ? 'Miễn phí' : usageSummary.isActive && currentPlan
                            ? `${currentPlan.code} (${usageSummary.daysRemaining} ngày)`
                            : 'Hết hạn gói'}
                        </span>
                      </div>
                    </div>

                    <div className="py-1">
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setUserMenuOpen(false);
                          setChangePasswordOpen(true);
                        }}
                        className="w-full px-4 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-2.5"
                      >
                        <span className="material-symbols-outlined text-[17px] text-slate-400">
                          key
                        </span>
                        Đổi mật khẩu
                      </button>

                      {IS_DEV_OR_DEMO && (
                        <Link
                          to="/extension-preview"
                          role="menuitem"
                          onClick={() => setUserMenuOpen(false)}
                          className="w-full px-4 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-2.5"
                        >
                          <span className="material-symbols-outlined text-[17px] text-slate-400">
                            extension
                          </span>
                          Xem trước Extension Popup
                        </Link>
                      )}

                      {IS_DEMO_MODE && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setUserMenuOpen(false);
                            resetDemoData();
                          }}
                          className="w-full px-4 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-2.5"
                        >
                          <span className="material-symbols-outlined text-[17px] text-slate-400">
                            restart_alt
                          </span>
                          Đặt lại dữ liệu DEMO
                        </button>
                      )}
                    </div>

                    <div className="pt-1 border-t border-slate-100">
                      <button
                        type="button"
                        role="menuitem"
                        onClick={handleLogout}
                        className="w-full px-4 py-2 text-left text-xs font-semibold text-rose-600 hover:bg-rose-50 flex items-center gap-2.5"
                      >
                        <span className="material-symbols-outlined text-[17px]">logout</span>
                        Đăng xuất
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Mobile Hamburger */}
            <button
              type="button"
              onClick={() => setMobileMenuOpen((o) => !o)}
              aria-label="Mở menu điều hướng"
              className="lg:hidden w-9 h-9 rounded-lg border border-slate-200 flex items-center justify-center text-slate-700 hover:bg-slate-100"
            >
              <span className="material-symbols-outlined text-[20px]">
                {mobileMenuOpen ? 'close' : 'menu'}
              </span>
            </button>
          </div>
        </div>

        {/* Mobile Nav Drawer */}
        {mobileMenuOpen && (
          <div className="lg:hidden border-t border-slate-200 bg-white px-4 py-3 space-y-1">
            {navItems.map((item) => {
              const active = item.composer ? isComposerRoute : location.pathname === item.to;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  onClick={(e) => handleNavClick(e, item)}
                  className={() =>
                    `px-3 py-2.5 rounded-lg text-xs font-semibold flex items-center gap-2 ${
                      active
                        ? 'bg-blue-50 text-blue-700'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`
                  }
                >
                  <span className="material-symbols-outlined text-[18px]">{item.icon}</span>
                  <span>{item.label}</span>
                </NavLink>
              );
            })}
            {!currentUser && (
              <div className="pt-2 mt-2 border-t border-slate-100 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    openAuthModal({ mode: 'login' });
                  }}
                  className="flex-1 h-9 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                >
                  <span className="material-symbols-outlined text-[16px]">login</span>
                  Đăng nhập
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    openAuthModal({ mode: 'register' });
                  }}
                  className="flex-1 h-9 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold"
                >
                  Đăng ký
                </button>
              </div>
            )}
            {IS_DEV_OR_DEMO && (
              <NavLink
                to="/extension-preview"
                className={({ isActive }) =>
                  `px-3 py-2.5 rounded-lg text-xs font-semibold flex items-center gap-2 ${
                    isActive
                      ? 'bg-blue-50 text-blue-700'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`
                }
              >
                <span className="material-symbols-outlined text-[18px]">extension</span>
                <span>Extension Popup Preview</span>
              </NavLink>
            )}
          </div>
        )}
      </header>

      {/* Desktop Auto-Update Banner */}
      {IS_DESKTOP_APP &&
        desktopUpdate &&
        (desktopUpdate.status === 'available' ||
          desktopUpdate.status === 'downloading' ||
          desktopUpdate.status === 'downloaded') && (
          <div
            role="status"
            className="bg-blue-50 border-b border-blue-200 text-blue-900"
          >
            <div className="max-w-[1440px] mx-auto px-4 lg:px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-[17px] text-blue-600">
                  system_update
                </span>
                <span>{desktopUpdate.message}</span>
              </div>
              <button
                type="button"
                disabled={desktopUpdate.status === 'downloading'}
                onClick={() => void handleDesktopUpdateClick()}
                className="h-7 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold"
              >
                {desktopUpdate.status === 'downloaded'
                  ? 'Khởi động lại để cài đặt'
                  : desktopUpdate.status === 'downloading'
                  ? `Đang tải ${desktopUpdate.percent ?? 0}%`
                  : 'Tải & Cập nhật ngay'}
              </button>
            </div>
          </div>
        )}

      {/* Extension Update Alert Banner */}
      {!IS_DESKTOP_APP && needsExtensionUpdate && !bannerDismissed && (
        <div
          role="alert"
          className="bg-rose-50 border-b border-rose-200 text-rose-900"
        >
          <div className="max-w-[1440px] mx-auto px-4 lg:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2 text-xs min-w-0">
              <span className="material-symbols-outlined text-[18px] text-rose-600 shrink-0">
                system_update
              </span>
              <span>
                Web đã có phiên bản Extension mới <strong>v{LATEST_EXTENSION_VERSION}</strong> (bạn đang chạy{' '}
                <strong>v{installedExtensionVersion}</strong>). Tải bản mới và bấm{' '}
                <strong>Tải lại (Reload)</strong> trong <code className="font-mono">chrome://extensions</code> để tránh lỗi đăng bài.
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <a
                href={EXTENSION_DOWNLOAD_HREF}
                download={EXTENSION_DOWNLOAD_FILENAME}
                onClick={() => setExtensionModalOpen(true)}
                className="h-8 px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center gap-1 shadow-xs"
              >
                <span className="material-symbols-outlined text-[15px]">download</span>
                Tải Extension v{LATEST_EXTENSION_VERSION}
              </a>
              <button
                type="button"
                onClick={() => setExtensionModalOpen(true)}
                className="h-8 px-3 rounded-lg border border-rose-200 bg-white hover:bg-rose-100/70 text-rose-700 text-xs font-semibold"
              >
                Hướng dẫn
              </button>
              <button
                type="button"
                aria-label="Đóng thông báo cập nhật extension"
                onClick={() => setBannerDismissed(true)}
                className="w-7 h-7 rounded-lg text-rose-500 hover:bg-rose-100 inline-flex items-center justify-center"
              >
                <span className="material-symbols-outlined text-[16px]">close</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 lg:px-6 py-5">
        {children}
      </main>

      <ChangePasswordModal
        open={changePasswordOpen}
        onClose={() => setChangePasswordOpen(false)}
      />

      <ExtensionGuideModal
        open={extensionModalOpen}
        onClose={() => setExtensionModalOpen(false)}
        installedVersion={installedExtensionVersion}
        needsUpdate={needsExtensionUpdate}
      />
    </div>
  );
};
