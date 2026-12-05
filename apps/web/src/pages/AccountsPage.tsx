import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AvatarImage } from '../components/AvatarImage';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ConnectAccountModal } from '../components/ConnectAccountModal';
import { ExtensionGuideModal } from '../components/ExtensionGuideModal';
import { IS_DEMO_MODE, IS_DESKTOP_APP, IS_DEV_OR_DEMO } from '../config/demoConfig';
import { getDesktopBridge, type AccountBrowserConfig, type BrowsingStatus } from '../services/desktopBridge';
import { syncProfileWithExtension } from '../services/extensionBridge';
import { useApp } from '../state/AppContext';
import type {
  DeviceConnectionStatus,
  ExtensionDevice,
  FacebookAccount,
  FacebookAccountStatus,
} from '../types/domain';
import { formatRelativeTimeVi, formatVietnamDateTime } from '../utils/dateTime';
import {
  buildWorkspaceBackup,
  downloadWorkspaceBackup,
  parseWorkspaceBackup,
} from '../utils/workspaceBackup';

const ACCOUNT_STATUS_STYLE: Record<
  FacebookAccountStatus,
  { label: string; badgeClass: string }
> = {
  CONNECTED: { label: 'Đã kết nối', badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  DISCONNECTED: { label: 'Đã ngắt kết nối', badgeClass: 'bg-slate-100 text-slate-600 border-slate-200' },
  EXPIRED: { label: 'Hết hạn phiên', badgeClass: 'bg-amber-50 text-amber-800 border-amber-200' },
  ERROR: { label: 'Lỗi kết nối', badgeClass: 'bg-rose-50 text-rose-700 border-rose-200' },
  UNVERIFIED: { label: 'Chưa xác minh', badgeClass: 'bg-slate-100 text-slate-700 border-slate-200' },
};

const DEVICE_STATUS_STYLE: Record<
  DeviceConnectionStatus,
  { label: string; badgeClass: string; dotClass: string }
> = {
  CONNECTED: {
    label: 'Đang kết nối',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    dotClass: 'bg-emerald-500',
  },
  OFFLINE: {
    label: 'Ngoại tuyến',
    badgeClass: 'bg-slate-100 text-slate-600 border-slate-200',
    dotClass: 'bg-slate-400',
  },
  REVOKED: {
    label: 'Đã thu hồi',
    badgeClass: 'bg-rose-50 text-rose-700 border-rose-200',
    dotClass: 'bg-rose-500',
  },
};

export const AccountsPage: React.FC = () => {
  const {
    currentUser,
    accounts,
    pages,
    groups,
    collections,
    collectionItems,
    savedPosts,
    draftPosts,
    devices,
    usageSummary,
    retryConnection,
    refreshAccountStatus,
    disconnectAccount,
    deleteAccount,
    syncPages,
    checkDeviceConnection,
    revokeDevice,
    importGroups,
    savePostTemplate,
    updateDraftSlot,
    addToast,
  } = useApp();

  const [connectModalOpen, setConnectModalOpen] = useState(false);
  const [guideModalOpen, setGuideModalOpen] = useState(false);
  const [disconnectTarget, setDisconnectTarget] = useState<FacebookAccount | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<FacebookAccount | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<ExtensionDevice | null>(null);
  const [syncingAccountId, setSyncingAccountId] = useState<string | null>(null);
  const [restoringBackup, setRestoringBackup] = useState(false);
  const [accountConfigs, setAccountConfigs] = useState<Record<string, AccountBrowserConfig>>({});
  const [proxyDrafts, setProxyDrafts] = useState<Record<string, string>>({});
  const [proxyBusyId, setProxyBusyId] = useState<string | null>(null);
  const [openingBrowserId, setOpeningBrowserId] = useState<string | null>(null);
  const [cookieOpenId, setCookieOpenId] = useState<string | null>(null);
  const [cookieInput, setCookieInput] = useState('');
  const [cookieBusy, setCookieBusy] = useState(false);
  const [browsingPanelId, setBrowsingPanelId] = useState<string | null>(null);
  const [browsingStatuses, setBrowsingStatuses] = useState<BrowsingStatus[]>([]);
  const [browsingDrafts, setBrowsingDrafts] = useState<Record<string, { minutes: number; mode: 'feed' | 'videos'; allowLikes: boolean }>>({});
  const [browsingBusy, setBrowsingBusy] = useState(false);
  const backupInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const desktop = getDesktopBridge();
    if (!desktop?.getBrowsingStatuses) return;
    let disposed = false;
    const refresh = () => { void desktop.getBrowsingStatuses().then(statuses => {
      if (!disposed) setBrowsingStatuses(statuses);
    }).catch(() => {}); };
    refresh();
    const timer = window.setInterval(refresh, 1000);
    return () => { disposed = true; window.clearInterval(timer); };
  }, []);

  const handleBrowsing = async (accountId: string, stop: boolean) => {
    const desktop = getDesktopBridge();
    if (!desktop) return;
    setBrowsingBusy(true);
    try {
      if (stop) await desktop.stopBrowsing(accountId);
      else await desktop.startBrowsing(accountId, browsingDrafts[accountId] ?? { minutes: 5, mode: 'feed', allowLikes: true });
      setBrowsingStatuses(await desktop.getBrowsingStatuses());
    } catch (error) {
      addToast('error', 'Không thể lướt Facebook', error instanceof Error ? error.message : 'Vui lòng thử lại.');
    } finally { setBrowsingBusy(false); }
  };

  useEffect(() => {
    if (!IS_DESKTOP_APP) return;
    const desktop = getDesktopBridge();
    if (!desktop) return;
    void desktop.getAccountConfigs().then((cfgs) => {
      setAccountConfigs(cfgs);
      const drafts: Record<string, string> = {};
      for (const [accId, cfg] of Object.entries(cfgs)) {
        drafts[accId] = cfg.proxyUrl ?? '';
      }
      setProxyDrafts(drafts);
    }).catch(() => {});
  }, [accounts.length]);

  const handleSaveProxy = async (accountId: string) => {
    const desktop = getDesktopBridge();
    if (!desktop) return;
    const raw = (proxyDrafts[accountId] ?? '').trim();
    setProxyBusyId(accountId);
    try {
      const res = await desktop.setAccountProxy(accountId, raw || null);
      if (!res.ok) {
        addToast('error', 'Proxy không hợp lệ', res.error);
        return;
      }
      const cfgs = await desktop.getAccountConfigs();
      setAccountConfigs(cfgs);
      addToast('success', raw ? 'Đã lưu Proxy cho hồ sơ' : 'Đã gỡ Proxy (dùng mạng máy tính)');
    } finally {
      setProxyBusyId(null);
    }
  };

  const handleTestProxy = async (accountId: string) => {
    const desktop = getDesktopBridge();
    if (!desktop) return;
    const raw = (proxyDrafts[accountId] ?? '').trim();
    setProxyBusyId(accountId);
    try {
      const res = await desktop.testAccountProxy(accountId, raw || null);
      if (!res.ok) {
        addToast('error', 'Kiểm tra Proxy thất bại', res.error);
        return;
      }
      const cfgs = await desktop.getAccountConfigs();
      setAccountConfigs(cfgs);
      addToast('success', `Kết nối thành công · IP: ${res.ip}`);
    } finally {
      setProxyBusyId(null);
    }
  };

  const handleOpenProfileBrowser = async (acc: FacebookAccount) => {
    const desktop = getDesktopBridge();
    if (!desktop) return;
    setOpeningBrowserId(acc.id);
    try {
      const res = await desktop.openProfileBrowser(acc.id);
      if (!res.ok) {
        addToast('error', 'Không mở được Chrome cho hồ sơ này', res.error);
      } else {
        addToast(
          'info',
          `Đã mở cửa sổ Chrome cho ${acc.displayName}`,
          'Hãy đăng nhập Facebook trên cửa sổ đó (app sẽ tự lưu cookie & nhận tên nick).'
        );
      }
    } finally {
      setOpeningBrowserId(null);
    }
  };

  const handleImportCookie = async (accountId: string) => {
    const desktop = getDesktopBridge();
    if (!desktop || cookieBusy) return;
    setCookieBusy(true);
    try {
      const res = await desktop.importAccountCookies(accountId, cookieInput);
      if (!res.ok) {
        addToast('error', 'Không thể nạp Cookie', res.error);
        return;
      }
      await retryConnection();
      addToast(
        'success',
        'Đã nạp Cookie Facebook',
        res.profile ? `Đã nhận hồ sơ: ${res.profile.displayName}` : 'Cookie đã được lưu vào hồ sơ trình duyệt.'
      );
      setCookieOpenId(null);
      setCookieInput('');
    } finally {
      setCookieBusy(false);
    }
  };

  const handleExportBackup = () => {
    const payload = buildWorkspaceBackup({
      groups,
      collections,
      collectionItems,
      savedPosts,
      draftPosts,
    });
    const filename = downloadWorkspaceBackup(payload);
    addToast(
      'success',
      'Đã tải file sao lưu cá nhân',
      `${filename} (${payload.groups.length} nhóm, ${payload.savedPosts.length} bài mẫu, ${payload.drafts.length} bài nháp).`
    );
  };

  const handleRestoreBackupFile = async (file: File | undefined) => {
    if (!file || restoringBackup) return;
    setRestoringBackup(true);
    try {
      const text = await file.text();
      const backup = parseWorkspaceBackup(text);
      let restoredGroups = 0;
      let restoredTemplates = 0;
      let restoredDrafts = 0;

      if (backup.groups.length > 0) {
        const res = await importGroups(
          backup.groups.map((g) => ({ ...g, facebookAccountId: null }))
        );
        if (res.ok) restoredGroups = res.data?.inserted.length ?? 0;
      }

      const existingSavedNames = new Set(savedPosts.map((s) => `${s.savedName ?? ''}|${s.content}`));
      for (const sp of backup.savedPosts) {
        if (existingSavedNames.has(`${sp.savedName}|${sp.content}`)) continue;
        const r = await savePostTemplate({
          savedName: sp.savedName,
          content: sp.content,
          linkUrl: sp.linkUrl,
          media: [],
        });
        if (r.ok) restoredTemplates++;
      }

      for (const draft of backup.drafts) {
        const existingDraft = draftPosts.find((d) => d.slotNumber === draft.slotNumber);
        if (existingDraft && !existingDraft.content.trim() && !existingDraft.linkUrl) {
          const r = await updateDraftSlot(draft.slotNumber, {
            content: draft.content,
            linkUrl: draft.linkUrl,
          });
          if (r.ok) restoredDrafts++;
        }
      }

      await retryConnection().catch(() => {});
      addToast(
        'success',
        'Đã khôi phục dữ liệu từ file',
        `Thêm ${restoredGroups} nhóm, ${restoredTemplates} bài mẫu, ${restoredDrafts} bài nháp trống.`
      );
    } catch (err) {
      addToast('error', 'Không thể đọc file sao lưu', err instanceof Error ? err.message : undefined);
    } finally {
      setRestoringBackup(false);
    }
  };

  const accountMap = new Map(accounts.map((a) => [a.id, a]));
  // Retain revoked records on the server for audit purposes, but keep the
  // everyday device list focused on extensions that can still be used.
  const activeDevices = devices.filter(
    (device) => !device.revokedAt && (!device.tokenExpiresAt || new Date(device.tokenExpiresAt) > new Date())
  );

  const handleRefreshAccount = async (acc: FacebookAccount) => {
    if (!IS_DEMO_MODE && acc.connectionType === 'MANUAL_PROFILE' && currentUser) {
      setSyncingAccountId(acc.id);
      try {
        const synced = await syncProfileWithExtension(currentUser.id, acc.id);
        await retryConnection();
        const hasName = Boolean(synced?.displayName && !/^facebook(?: #\d+)?$/i.test(synced.displayName.trim()));
        addToast(
          hasName ? 'success' : 'warning',
          hasName ? `Đã cập nhật tên: ${synced!.displayName}` : 'Chưa đọc được tên và ảnh Facebook',
          hasName && synced?.avatarUrl
            ? IS_DESKTOP_APP
              ? 'Đã đồng bộ tên và ảnh đại diện từ trình duyệt riêng của hồ sơ.'
              : 'Đã đồng bộ tên và ảnh đại diện từ trình duyệt Chrome.'
            : hasName
            ? 'Đã cập nhật tên. Chưa đọc được ảnh đại diện; giữ ảnh hiện tại.'
            : IS_DESKTOP_APP
            ? 'Mới nhận được thông tin phiên đăng nhập. Hãy mở trang cá nhân Facebook, chờ tải xong rồi thử lại.'
            : 'Hãy đảm bảo đã đăng nhập Facebook và cấp quyền đọc Facebook trong extension.'
        );
      } catch (error) {
        addToast(
          'warning',
          'Chưa đồng bộ được tên & ảnh Facebook',
          error instanceof Error ? error.message : 'Kiểm tra kết nối extension rồi thử lại.'
        );
      } finally {
        setSyncingAccountId(null);
      }
      return;
    }

    const res = await refreshAccountStatus(acc.id);
    if (!res.ok || !res.data) {
      addToast('error', 'Không thể kiểm tra trạng thái', res.error);
      return;
    }
    const label = ACCOUNT_STATUS_STYLE[res.data.status].label;
    addToast(
      'info',
      `Trạng thái hiện tại: ${label}`,
      res.data.connectionType === 'MANUAL_PROFILE'
        ? 'Hồ sơ trình duyệt/thủ công không tự xác minh qua Meta OAuth.'
        : IS_DEMO_MODE
        ? 'Chế độ DEMO giữ nguyên trạng thái thực tế của hồ sơ.'
        : 'Đã cập nhật trạng thái kết nối từ Meta.'
    );
  };

  const handleSyncPages = async (acc: FacebookAccount) => {
    const res = await syncPages(acc.id);
    if (!res.ok || !res.data) {
      addToast('error', 'Không thể đồng bộ Fanpage', res.error);
      return;
    }
    addToast('info', 'Kiểm tra Fanpage hoàn tất', res.data.message);
  };

  const handleCheckDevice = async (deviceId: string, deviceName: string) => {
    const res = await checkDeviceConnection(deviceId);
    if (!res.ok) {
      addToast('error', 'Không thể kiểm tra kết nối', res.error);
      return;
    }
    addToast('success', IS_DEMO_MODE ? 'Đã cập nhật tín hiệu thiết bị (DEMO)' : 'Thiết bị đang kết nối', deviceName);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            {IS_DESKTOP_APP
              ? 'Quản lý Hồ sơ Facebook & Proxy riêng'
              : 'Tài khoản Facebook, Fanpage & Thiết bị Extension'}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {IS_DESKTOP_APP
              ? `Mỗi hồ sơ có thư mục trình duyệt Chrome riêng và Proxy riêng biệt (${usageSummary.accountsUsed}/${usageSummary.accountsLimit} hồ sơ).`
              : `Quản lý hồ sơ kết nối (${usageSummary.accountsUsed}/${usageSummary.accountsLimit} hiện tại), quyền đăng Fanpage và thiết bị tiện ích mở rộng.`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!IS_DESKTOP_APP && (
            <button
              type="button"
              onClick={() => setGuideModalOpen(true)}
              className="h-9 px-3.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <span className="material-symbols-outlined text-[17px]">extension</span>
              Kết nối Extension
            </button>
          )}
          <button
            type="button"
            onClick={() => setConnectModalOpen(true)}
            className="h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <span className="material-symbols-outlined text-[17px]">person_add</span>
            Thêm hồ sơ Facebook
          </button>
        </div>
      </div>

      {/* Section 1: Facebook Accounts */}
      <section className="space-y-3.5">
        <div className="flex items-center justify-between px-1">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Hồ sơ Facebook ({accounts.length})
            </h2>
            {!IS_DESKTOP_APP && (
              <p className="text-xs text-slate-500 mt-0.5">
                Phân biệt rõ hồ sơ Meta OAuth (đăng Fanpage) và hồ sơ thủ công (nhóm Facebook).
              </p>
            )}
          </div>
        </div>

        {accounts.length === 0 ? (
          <div className="bg-white rounded-2xl border border-slate-200/85 shadow-2xs p-10 text-center text-xs text-slate-500 space-y-2">
            <span className="material-symbols-outlined text-[34px] text-slate-300">
              account_circle
            </span>
            <p>Chưa có hồ sơ Facebook nào được thêm.</p>
          </div>
        ) : (
          <div className="space-y-3.5">
            {accounts.map((acc) => {
              const st = ACCOUNT_STATUS_STYLE[acc.status];
              const accPages = pages.filter((p) => p.facebookAccountId === acc.id);
              const browsing = browsingStatuses.find(session => session.accountId === acc.id);
              const isBrowsing = !!browsing && ['starting', 'running', 'stopping'].includes(browsing.status);
              const browsingOptions = (isBrowsing ? browsing?.options : undefined) ?? browsingDrafts[acc.id] ?? { minutes: 5, mode: 'feed' as const, allowLikes: true };
              const updateBrowsingOptions = (patch: Partial<typeof browsingOptions>) => setBrowsingDrafts(previous => ({ ...previous, [acc.id]: { ...(previous[acc.id] ?? browsingOptions), ...patch } }));
              return (
                <div key={acc.id} className="bg-white rounded-2xl border border-slate-200/85 shadow-2xs overflow-hidden transition-shadow hover:shadow-xs">
                <div
                  className="p-4 sm:px-5 flex flex-col lg:flex-row lg:items-center justify-between gap-3.5"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <AvatarImage
                      src={acc.avatarUrl}
                      alt={acc.displayName}
                      className="w-11 h-11 rounded-2xl object-cover border border-slate-200/90 shrink-0"
                      fallback={
                        <div className="w-11 h-11 rounded-2xl bg-blue-50 text-blue-700 font-bold text-sm flex items-center justify-center shrink-0">
                          {acc.displayName.slice(0, 2).toUpperCase()}
                        </div>
                      }
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="text-[15px] font-bold text-slate-900 truncate">{acc.displayName}</p>
                        <span
                          className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${st.badgeClass}`}
                        >
                          {st.label}
                        </span>
                        {!IS_DESKTOP_APP && (
                          <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-semibold">
                            {acc.connectionType === 'META_OAUTH' ? 'Meta OAuth' : 'Hồ sơ thủ công'}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500 mt-1">
                        <span>
                          UID:{' '}
                          <code className="font-mono text-slate-700">
                            {acc.facebookUid ?? 'Chưa xác định'}
                          </code>
                        </span>
                        {(!IS_DESKTOP_APP || accPages.length > 0) && (
                          <span>Fanpage liên kết: {accPages.length}</span>
                        )}
                        <span>
                          Kết nối gần nhất:{' '}
                          {acc.lastConnectedAt ? formatVietnamDateTime(acc.lastConnectedAt) : 'Chưa kết nối'}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {IS_DESKTOP_APP && (
                      <>
                        <button
                          type="button"
                          disabled={openingBrowserId === acc.id}
                          onClick={() => void handleOpenProfileBrowser(acc)}
                          className="h-8.5 px-3.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-2xs"
                        >
                          <span className="material-symbols-outlined text-[16px]">open_in_browser</span>
                          {openingBrowserId === acc.id ? 'Đang mở...' : 'Mở trình duyệt FB'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setBrowsingPanelId(previous => previous === acc.id ? null : acc.id)}
                          className={`h-8.5 px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                            isBrowsing || browsingPanelId === acc.id
                              ? 'border-blue-300 bg-blue-100 text-blue-800'
                              : 'border-blue-200 bg-blue-50/70 hover:bg-blue-100 text-blue-700'
                          }`}
                        >
                          <span aria-hidden="true" className="material-symbols-outlined text-[16px]">subscriptions</span>
                          {isBrowsing ? 'Đang lướt · Xem / Dừng' : 'Lướt & xem'}
                        </button>
                      </>
                    )}
                    {acc.status !== 'DISCONNECTED' && (
                      <button
                        type="button"
                        disabled={syncingAccountId === acc.id}
                        onClick={() => handleRefreshAccount(acc)}
                        className="h-8.5 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-700 text-xs font-semibold"
                      >
                        {syncingAccountId === acc.id
                          ? 'Đang cập nhật...'
                          : !IS_DEMO_MODE && acc.connectionType === 'MANUAL_PROFILE'
                          ? 'Cập nhật tên & ảnh FB'
                          : 'Kiểm tra trạng thái'}
                      </button>
                    )}
                    {acc.connectionType === 'META_OAUTH' && acc.status === 'CONNECTED' && (
                      <button
                        type="button"
                        onClick={() => handleSyncPages(acc)}
                        className="h-8.5 px-3 rounded-xl border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-semibold"
                      >
                        Đồng bộ Fanpage
                      </button>
                    )}
                    {IS_DESKTOP_APP && (
                      <button
                        type="button"
                        onClick={() => {
                          setCookieOpenId((prev) => (prev === acc.id ? null : acc.id));
                          setCookieInput('');
                        }}
                        className={`h-8.5 px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1 transition-colors ${
                          cookieOpenId === acc.id
                            ? 'border-amber-300 bg-amber-50 text-amber-800'
                            : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-600'
                        }`}
                      >
                        <span className="material-symbols-outlined text-[15px]">cookie</span>
                        Nạp Cookie
                      </button>
                    )}
                    {acc.status !== 'DISCONNECTED' && (
                      <button
                        type="button"
                        onClick={() => setDisconnectTarget(acc)}
                        className="h-8.5 px-2.5 rounded-xl border border-slate-200 bg-white hover:bg-amber-50 hover:border-amber-200 hover:text-amber-800 text-slate-600 text-xs font-semibold"
                      >
                        Ngắt kết nối
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(acc)}
                      className="h-8.5 px-2.5 rounded-xl border border-slate-200 bg-white hover:bg-rose-50 hover:border-rose-200 hover:text-rose-700 text-slate-600 text-xs font-semibold inline-flex items-center gap-1"
                    >
                      <span className="material-symbols-outlined text-[15px]">delete</span>
                      Xóa hồ sơ
                    </button>
                  </div>
                </div>
                {IS_DESKTOP_APP && (browsingPanelId === acc.id || isBrowsing) && (
                  <div className="mx-4 mb-3 px-4 py-3 rounded-xl border border-blue-200/70 bg-blue-50/50 space-y-2">
                    <div className="flex flex-wrap items-center gap-3 text-xs text-slate-700">
                      <label className="inline-flex items-center gap-2">
                        Chế độ
                        <select aria-label="Chế độ lướt" value={browsingOptions.mode} disabled={isBrowsing || browsingBusy} onChange={e => updateBrowsingOptions({ mode: e.target.value as 'feed' | 'videos' })} className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white">
                          <option value="feed">Bảng tin & video</option>
                          <option value="videos">Trang video</option>
                        </select>
                      </label>
                      <label className="inline-flex items-center gap-2">
                        Thời lượng
                        <input aria-label="Thời lượng lướt (phút)" type="number" min={1} max={60} value={browsingOptions.minutes} disabled={isBrowsing || browsingBusy} onChange={e => updateBrowsingOptions({ minutes: Number(e.target.value) })} className="h-8 w-16 px-2 rounded-lg border border-slate-200 bg-white" />
                        phút
                      </label>
                      <label className="inline-flex items-center gap-2">
                        <input type="checkbox" checked={browsingOptions.allowLikes} disabled={isBrowsing || browsingBusy} onChange={e => updateBrowsingOptions({ allowLikes: e.target.checked })} />
                        Thỉnh thoảng thích bài (tối đa 3/lượt)
                      </label>
                      <button type="button" disabled={browsingBusy || browsing?.status === 'stopping' || (!isBrowsing && (!Number.isInteger(browsingOptions.minutes) || browsingOptions.minutes < 1 || browsingOptions.minutes > 60))} onClick={() => void handleBrowsing(acc.id, isBrowsing)} className={`h-8 px-3.5 rounded-lg text-white text-xs font-semibold disabled:opacity-50 ${isBrowsing ? 'bg-rose-600 hover:bg-rose-700' : 'bg-blue-600 hover:bg-blue-700'}`}>
                        {browsingBusy ? 'Đang xử lý…' : isBrowsing ? 'Dừng lướt' : 'Bắt đầu lướt'}
                      </button>
                    </div>
                    {browsing && <p role="status" className={`text-xs ${browsing.status === 'error' ? 'text-rose-700' : 'text-blue-800'}`}>
                      {browsing.message} · {browsing.steps} lượt · {browsing.likes} lượt thích{isBrowsing ? ` · Còn ${Math.max(0, Math.ceil((browsing.endsAt - Date.now()) / 60000))} phút` : ''}
                    </p>}
                    <p className="text-[11px] text-slate-500">Dùng phiên đăng nhập và proxy của hồ sơ này. Video phát không tiếng. Tự dừng khi hết giờ hoặc khi bắt đầu đăng bài.</p>
                  </div>
                )}
                {IS_DESKTOP_APP && (
                  <div className="mx-4 mb-3.5 px-3 py-2.5 rounded-xl bg-slate-50/90 border border-slate-200/70 flex flex-wrap items-center gap-2">
                    <span className="text-[11px] font-semibold text-slate-600 inline-flex items-center gap-1">
                      <span className="material-symbols-outlined text-[14px] text-slate-400">vpn_key</span>
                      Proxy riêng:
                    </span>
                    <input
                      type="text"
                      value={proxyDrafts[acc.id] ?? ''}
                      onChange={(e) => setProxyDrafts((prev) => ({ ...prev, [acc.id]: e.target.value }))}
                      placeholder="Để trống = mạng máy · Hoặc nhập http://user:pass@ip:port / ip:port:user:pass"
                      className="flex-1 min-w-[220px] h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/25"
                    />
                    <button
                      type="button"
                      disabled={proxyBusyId === acc.id}
                      onClick={() => void handleSaveProxy(acc.id)}
                      className="h-8 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-50 text-slate-700 text-xs font-semibold"
                    >
                      Lưu Proxy
                    </button>
                    <button
                      type="button"
                      disabled={proxyBusyId === acc.id}
                      onClick={() => void handleTestProxy(acc.id)}
                      className="h-8 px-3 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-50 text-emerald-800 text-xs font-semibold"
                    >
                      {proxyBusyId === acc.id ? 'Đang test...' : 'Kiểm tra IP'}
                    </button>
                    {accountConfigs[acc.id]?.lastTestedIp && (
                      <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-[10px] font-mono text-emerald-700">
                        IP: {accountConfigs[acc.id].lastTestedIp}
                      </span>
                    )}
                  </div>
                )}
                {IS_DESKTOP_APP && cookieOpenId === acc.id && (
                  <div className="px-4 pb-3.5 pt-2 bg-amber-50/60 border-t border-amber-100 flex flex-wrap items-center gap-2">
                    <span className="text-[11px] font-semibold text-amber-900">
                      Dán Cookie FB (c_user=...; xs=... hoặc JSON):
                    </span>
                    <input
                      type="text"
                      value={cookieInput}
                      onChange={(e) => setCookieInput(e.target.value)}
                      placeholder="c_user=...; xs=...; datr=..."
                      className="flex-1 min-w-[240px] h-8 px-2.5 rounded-lg border border-amber-200 bg-white text-xs font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-400/30"
                    />
                    <button
                      type="button"
                      disabled={cookieBusy || !cookieInput.trim()}
                      onClick={() => void handleImportCookie(acc.id)}
                      className="h-8 px-3 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-xs font-semibold"
                    >
                      {cookieBusy ? 'Đang nạp...' : 'Lưu & Nhận nick'}
                    </button>
                    <button
                      type="button"
                      disabled={cookieBusy}
                      onClick={() => { setCookieOpenId(null); setCookieInput(''); }}
                      className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-slate-600 text-xs font-semibold"
                    >
                      Đóng
                    </button>
                  </div>
                )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Section 2: Fanpages */}
      {(!IS_DESKTOP_APP || pages.length > 0) && (
      <section className="bg-white rounded-2xl border border-slate-200/85 shadow-2xs overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100">
          <h2 className="text-sm font-bold text-slate-900">
            Fanpage đã đồng bộ ({pages.length})
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Chỉ các Fanpage có quyền đăng (<code className="font-mono">canPublish = true</code>) mới
            được chọn trong màn hình Đăng bài.
          </p>
        </div>

        {pages.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            Chưa có Fanpage nào được đồng bộ từ hồ sơ Meta OAuth.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-5 py-3 font-semibold">Tên Fanpage</th>
                  <th className="px-5 py-3 font-semibold">Page UID</th>
                  <th className="px-5 py-3 font-semibold">Hồ sơ quản lý</th>
                  <th className="px-5 py-3 font-semibold">Quyền đăng bài</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pages.map((pg) => {
                  const parent = accountMap.get(pg.facebookAccountId);
                  return (
                    <tr key={pg.id} className="hover:bg-slate-50/70">
                      <td className="px-5 py-3">
                        <p className="font-bold text-slate-900">{pg.pageName}</p>
                        <a
                          href={pg.pageUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[11px] text-blue-600 hover:underline"
                        >
                          {pg.pageUrl}
                        </a>
                      </td>
                      <td className="px-5 py-3 font-mono text-slate-600">{pg.pageUid}</td>
                      <td className="px-5 py-3 text-slate-700">
                        {parent ? parent.displayName : '—'}
                      </td>
                      <td className="px-5 py-3">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            pg.canPublish
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-rose-50 text-rose-700'
                          }`}
                        >
                          {pg.canPublish ? 'Có quyền đăng' : 'Không có quyền đăng'}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
      )}

      {/* Section 3: Extension Devices */}
      {!IS_DESKTOP_APP && (
      <section className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Thiết bị Chrome Extension ({activeDevices.length})
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Trạng thái thiết bị được tính từ thời điểm hoạt động gần nhất và trạng thái thu hồi.
            </p>
          </div>
          {IS_DEV_OR_DEMO && (
            <Link
              to="/extension-preview"
              className="text-xs font-semibold text-blue-600 hover:underline inline-flex items-center gap-1"
            >
              Xem trước Extension Popup
              <span className="material-symbols-outlined text-[15px]">open_in_new</span>
            </Link>
          )}
        </div>

        {activeDevices.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 space-y-2">
            <span className="material-symbols-outlined text-[34px] text-slate-300">devices</span>
            <p>Chưa có thiết bị Extension nào được kết nối.</p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {activeDevices.map((dev) => {
              const st = DEVICE_STATUS_STYLE[dev.connectionStatus];
              const isRevoked = dev.connectionStatus === 'REVOKED';
              return (
                <div
                  key={dev.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className={`w-2 h-2 rounded-full ${st.dotClass}`} />
                      <p className="text-sm font-bold text-slate-900">{dev.deviceName}</p>
                      <span
                        className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${st.badgeClass}`}
                      >
                        {st.label}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500">
                      <span>Phiên bản: {dev.extensionVersion}</span>
                      <span>
                        Hoạt động gần nhất: {formatRelativeTimeVi(dev.lastSeenAt)} (
                        {formatVietnamDateTime(dev.lastSeenAt)})
                      </span>
                      {dev.revokedAt && (
                        <span className="text-rose-600">
                          Đã thu hồi lúc: {formatVietnamDateTime(dev.revokedAt)}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={isRevoked}
                      onClick={() => handleCheckDevice(dev.id, dev.deviceName)}
                      className="h-8 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed text-slate-700 text-xs font-semibold"
                    >
                      Kiểm tra kết nối
                    </button>
                    {!isRevoked && (
                      <button
                        type="button"
                        onClick={() => setRevokeTarget(dev)}
                        className="h-8 px-3 rounded-lg border border-rose-200 bg-white hover:bg-rose-50 text-rose-700 text-xs font-semibold"
                      >
                        Thu hồi thiết bị
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
      )}

      {/* Personal Backup & Restore (User-Owned Storage) */}
      <section className="bg-white rounded-2xl border border-slate-200/85 shadow-2xs overflow-hidden">
        <div className="px-5 py-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Sao lưu &amp; Khôi phục dữ liệu trên máy của bạn
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Xuất toàn bộ danh sách nhóm, bài viết mẫu và bài nháp thành file JSON lưu trữ riêng trên máy tính để tự bảo vệ dữ liệu hoặc chuyển sang trình duyệt khác.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleExportBackup}
              className="h-9 px-3.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <span className="material-symbols-outlined text-[16px]">download</span>
              Xuất file sao lưu (.json)
            </button>
            <button
              type="button"
              disabled={restoringBackup}
              onClick={() => backupInputRef.current?.click()}
              className="h-9 px-3.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:bg-slate-400 text-white text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <span className="material-symbols-outlined text-[16px]">upload</span>
              {restoringBackup ? 'Đang khôi phục...' : 'Khôi phục từ file'}
            </button>
            <input
              ref={backupInputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => {
                void handleRestoreBackupFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </div>
        </div>
      </section>

      <ConnectAccountModal
        open={connectModalOpen}
        onClose={() => setConnectModalOpen(false)}
        onDesktopProfileCreated={async () => {
          const desktop = getDesktopBridge();
          if (!desktop) return;
          const cfgs = await desktop.getAccountConfigs();
          setAccountConfigs(cfgs);
          const drafts: Record<string, string> = {};
          for (const [accId, cfg] of Object.entries(cfgs)) {
            drafts[accId] = cfg.proxyUrl ?? '';
          }
          setProxyDrafts(drafts);
        }}
      />
      <ExtensionGuideModal open={guideModalOpen} onClose={() => setGuideModalOpen(false)} />

      <ConfirmDialog
        open={Boolean(disconnectTarget)}
        title="Ngắt kết nối hồ sơ Facebook?"
        description={`Hồ sơ "${disconnectTarget?.displayName ?? ''}" sẽ chuyển sang trạng thái Đã ngắt kết nối (DISCONNECTED) và vẫn giữ lại lịch sử các tác vụ cũ.`}
        confirmLabel="Ngắt kết nối"
        onCancel={() => setDisconnectTarget(null)}
        onConfirm={async () => {
          if (disconnectTarget) {
            const res = await disconnectAccount(disconnectTarget.id);
            if (!res.ok) {
              addToast('error', 'Không thể ngắt kết nối', res.error);
            } else {
              addToast('info', 'Đã ngắt kết nối hồ sơ', disconnectTarget.displayName);
            }
          }
          setDisconnectTarget(null);
        }}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Xóa hoàn toàn hồ sơ Facebook?"
        description={`Xóa hồ sơ "${deleteTarget?.displayName ?? ''}" sẽ gỡ bỏ hồ sơ này cùng danh sách nhóm/Fanpage gắn riêng với nó (lịch sử các lượt đã đăng vẫn được giữ lại).`}
        confirmLabel="Xóa hồ sơ"
        onCancel={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (deleteTarget) {
            const res = await deleteAccount(deleteTarget.id);
            if (!res.ok) {
              addToast('error', 'Không thể xóa hồ sơ', res.error);
            } else {
              addToast('success', 'Đã xóa hồ sơ', deleteTarget.displayName);
            }
          }
          setDeleteTarget(null);
        }}
      />

      <ConfirmDialog
        open={Boolean(revokeTarget)}
        title="Thu hồi quyền truy cập thiết bị?"
        description={`Thiết bị "${revokeTarget?.deviceName ?? ''}" sẽ chuyển sang trạng thái Đã thu hồi (REVOKED) và không thể kết nối lại bằng phiên cũ.`}
        confirmLabel="Thu hồi thiết bị"
        onCancel={() => setRevokeTarget(null)}
        onConfirm={async () => {
          if (revokeTarget) {
            const res = await revokeDevice(revokeTarget.id);
            if (!res.ok) {
              addToast('error', 'Không thể thu hồi thiết bị', res.error);
            } else {
              addToast('warning', 'Đã thu hồi thiết bị', revokeTarget.deviceName);
            }
          }
          setRevokeTarget(null);
        }}
      />
    </div>
  );
};
