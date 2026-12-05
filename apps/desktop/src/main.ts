import { existsSync } from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow, ipcMain, net, protocol } from 'electron';
import { pathToFileURL } from 'node:url';
import { DesktopBrowserRunner } from './browserRunner';
import { parseProxyInput } from './proxy';
import { DesktopStore, type DesktopWorkspaceData } from './store';
import { createDesktopUpdater } from './updater';

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'fbmedia',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
  },
]);

let mainWindow: BrowserWindow | null = null;
let store: DesktopStore;
let runner: DesktopBrowserRunner;

function sendToRenderer(payload: unknown) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('desktop:event', payload);
  }
}

async function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1024,
    minHeight: 700,
    title: `FB POST PRO v${app.getVersion()}`,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  const devUrl = process.env.DESKTOP_DEV_URL;
  if (devUrl) {
    await mainWindow.loadURL(devUrl);
  } else {
    const indexHtml = path.resolve(__dirname, '../web-dist/index.html');
    if (existsSync(indexHtml)) {
      await mainWindow.loadFile(indexHtml);
    } else {
      await mainWindow.loadURL('data:text/html,<h2>Chưa build web-dist. Chạy npm/bun build:desktop.</h2>');
    }
  }
}

function resolveDesktopDataDir(): string {
  if (process.env.FB_POST_PRO_DATA_DIR) return process.env.FB_POST_PRO_DATA_DIR;
  if (process.platform === 'win32' && existsSync('D:\\')) {
    return 'D:\\FB-POST-PRO\\Data';
  }
  return app.getPath('userData');
}

app.whenReady().then(async () => {
  store = new DesktopStore(resolveDesktopDataDir());
  runner = new DesktopBrowserRunner(store, (event) => sendToRenderer(event));
  const updater = createDesktopUpdater((updateState) =>
    sendToRenderer({ type: 'update-state', updateState })
  );

  protocol.handle('fbmedia', (request) => {
    const url = new URL(request.url);
    const id = decodeURIComponent(url.pathname.replace(/^\/+/, '') || url.hostname);
    const entry = store.getMediaFile(id);
    if (!entry) return new Response('Not found', { status: 404 });
    return net.fetch(pathToFileURL(entry.filePath).toString());
  });

  ipcMain.handle('desktop:get-version', () => app.getVersion());

  ipcMain.handle('desktop:load-workspace', () => store.loadWorkspace());

  ipcMain.handle('desktop:save-workspace', async (_e, data: DesktopWorkspaceData) => {
    await store.runExclusive(() => {
      store.saveWorkspace(data);
    });
  });

  ipcMain.handle(
    'desktop:save-media',
    (_e, payload: { id: string; bytes: number[]; meta: { mimeType: string; originalName: string } }) => {
      const saved = store.saveMediaFile(payload.id, new Uint8Array(payload.bytes), payload.meta);
      return { fileUrl: `fbmedia://local/${encodeURIComponent(saved.id)}` };
    }
  );

  ipcMain.handle('desktop:delete-media', (_e, id: string) => {
    store.deleteMediaFile(id);
  });

  ipcMain.handle('desktop:get-account-configs', () => store.getAccountConfigs());
  ipcMain.handle('desktop:save-composer-settings', async (_e, payload: { accountId: string; settings: import('@fb-marketing-pro/shared').ProfileComposerSettings }) => {
    if (!store.loadWorkspace()?.accounts.some(account => account.id === payload.accountId)) throw Error('Không tìm thấy hồ sơ Facebook.');
    await store.runExclusive(() => store.setAccountConfig(payload.accountId, { composerSettings: payload.settings }));
  });

  ipcMain.handle('desktop:set-account-proxy', async (_e, payload: { accountId: string; proxyUrl: string | null }) => {
    try {
      const parsed = parseProxyInput(payload.proxyUrl);
      store.setAccountConfig(payload.accountId, {
        proxyUrl: parsed ? parsed.normalized : null,
        ...(parsed ? {} : { lastTestedIp: null, lastTestedAt: null }),
      });
      await runner.closeAccountBrowser(payload.accountId);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Proxy không hợp lệ.' };
    }
  });

  ipcMain.handle('desktop:test-account-proxy', (_e, payload: { accountId: string; proxyUrl?: string | null }) =>
    runner.testProxy(payload.accountId, payload.proxyUrl)
  );

  ipcMain.handle('desktop:open-profile-browser', (_e, accountId: string, destination?: 'groups') =>
    runner.openProfileBrowser(accountId, destination)
  );

  ipcMain.handle('desktop:import-account-cookies', (_e, payload: { accountId: string; cookieText: string }) =>
    runner.importAccountCookies(payload.accountId, payload.cookieText)
  );

  ipcMain.handle('desktop:sync-profile-browser', (_e, accountId: string) =>
    runner.syncProfileFromBrowser(accountId)
  );

  ipcMain.handle('desktop:scan-groups', (_e, accountId: string | null) =>
    runner.scanGroups(accountId)
  );

  ipcMain.handle('desktop:get-runner-status', () => runner.getSyncStatus());
  ipcMain.handle('desktop:get-browsing-status', () => runner.getBrowsingStatuses());
  ipcMain.handle('desktop:start-browsing', (_e, p: { accountId: string; options: import('./browsingSessions').BrowsingOptions }) =>
    runner.startBrowsing(p.accountId, p.options)
  );
  ipcMain.handle('desktop:stop-browsing', (_e, accountId: string) => runner.stopBrowsing(accountId));
  ipcMain.handle('desktop:set-post-delay', (_e, minutes: number) => runner.setPostDelay(minutes));
  ipcMain.handle('desktop:set-groups-per-batch', (_e, count: number) => runner.setGroupsPerBatch(count));
  ipcMain.handle('desktop:set-anti-spam', (_e, enabled: boolean) => runner.setAntiSpam(enabled));
  ipcMain.handle('desktop:set-loop-config', (_e, p: { loopEnabled: boolean; loopDelayMinutes: number; taskId?: string | null }) =>
    runner.setLoopConfig(p.loopEnabled, p.loopDelayMinutes, p.taskId)
  );
  ipcMain.handle('desktop:start-queue', (_e, p: { taskId: string; options: Record<string, unknown> }) =>
    runner.startQueue(p.taskId, p.options)
  );
  ipcMain.handle('desktop:stop-queue', () => runner.stopQueue());
  ipcMain.handle('desktop:clear-safety-lock', () => runner.clearSafetyLock());

  ipcMain.handle('desktop:get-update-state', () => updater.getState());
  ipcMain.handle('desktop:check-updates', () => updater.checkForUpdates());
  ipcMain.handle('desktop:download-update', () => updater.downloadUpdate());
  ipcMain.handle('desktop:install-update', () => updater.installUpdate());

  await createWindow();

  // Optional non-intrusive background update check 5s after startup
  setTimeout(() => {
    void updater.checkForUpdates().catch(() => {});
  }, 5000);
});

app.on('window-all-closed', () => {
  void runner?.shutdown().finally(() => {
    if (process.platform !== 'darwin') app.quit();
  });
});
