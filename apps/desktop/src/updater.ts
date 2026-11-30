import { app } from 'electron';
import { autoUpdater } from 'electron-updater';

export interface DesktopUpdateState {
  status: 'idle' | 'checking' | 'available' | 'not-available' | 'downloading' | 'downloaded' | 'error';
  currentVersion: string;
  availableVersion: string | null;
  percent: number | null;
  message: string | null;
}

export function createDesktopUpdater(onStateChanged: (state: DesktopUpdateState) => void) {
  let state: DesktopUpdateState = {
    status: 'idle',
    currentVersion: app.getVersion(),
    availableVersion: null,
    percent: null,
    message: null,
  };

  const emit = (patch: Partial<DesktopUpdateState>) => {
    state = { ...state, ...patch };
    onStateChanged(state);
  };

  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('checking-for-update', () => {
    emit({ status: 'checking', message: 'Đang kiểm tra bản cập nhật mới...' });
  });

  autoUpdater.on('update-available', (info) => {
    emit({
      status: 'available',
      availableVersion: info.version ?? null,
      percent: null,
      message: `Đã có phiên bản mới v${info.version}. Bấm "Tải & Cài cập nhật" để nâng cấp.`,
    });
  });

  autoUpdater.on('update-not-available', () => {
    emit({
      status: 'not-available',
      availableVersion: null,
      percent: null,
      message: `Bạn đang dùng phiên bản mới nhất (v${state.currentVersion}).`,
    });
  });

  autoUpdater.on('download-progress', (progress) => {
    emit({
      status: 'downloading',
      percent: Math.round(progress.percent ?? 0),
      message: `Đang tải bản cập nhật (${Math.round(progress.percent ?? 0)}%)...`,
    });
  });

  autoUpdater.on('update-downloaded', (info) => {
    emit({
      status: 'downloaded',
      availableVersion: info.version ?? state.availableVersion,
      percent: 100,
      message: `Đã tải xong bản v${info.version ?? state.availableVersion}. Bấm "Khởi động lại để cài đặt".`,
    });
  });

  autoUpdater.on('error', (err) => {
    emit({
      status: 'error',
      percent: null,
      message: err?.message ? `Lỗi kiểm tra cập nhật: ${err.message}` : 'Không thể kiểm tra cập nhật lúc này.',
    });
  });

  return {
    getState: () => state,
    async checkForUpdates(): Promise<DesktopUpdateState> {
      if (!app.isPackaged) {
        emit({
          status: 'not-available',
          message: `Đang chạy bản phát triển (v${state.currentVersion}). Đóng gói .exe để nhận cập nhật từ GitHub Releases.`,
        });
        return state;
      }
      try {
        await autoUpdater.checkForUpdates();
      } catch (err) {
        emit({
          status: 'error',
          message: err instanceof Error ? err.message : 'Không kiểm tra được cập nhật.',
        });
      }
      return state;
    },
    async downloadUpdate(): Promise<DesktopUpdateState> {
      if (!app.isPackaged) return state;
      try {
        emit({ status: 'downloading', percent: 0, message: 'Đang bắt đầu tải bản cập nhật...' });
        await autoUpdater.downloadUpdate();
      } catch (err) {
        emit({
          status: 'error',
          message: err instanceof Error ? err.message : 'Tải bản cập nhật thất bại.',
        });
      }
      return state;
    },
    installUpdate(): void {
      if (!app.isPackaged) return;
      autoUpdater.quitAndInstall(false, true);
    },
  };
}
