import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('fbDesktop', {
  isDesktop: true,
  getAppVersion: () => ipcRenderer.invoke('desktop:get-version'),
  loadWorkspace: () => ipcRenderer.invoke('desktop:load-workspace'),
  saveWorkspace: (data: unknown) => ipcRenderer.invoke('desktop:save-workspace', data),
  saveMediaFile: (id: string, bytes: Uint8Array, meta: { mimeType: string; originalName: string }) =>
    ipcRenderer.invoke('desktop:save-media', { id, bytes: Array.from(bytes), meta }),
  deleteMediaFile: (id: string) => ipcRenderer.invoke('desktop:delete-media', id),
  getAccountConfigs: () => ipcRenderer.invoke('desktop:get-account-configs'),
  saveComposerSettings: (accountId: string, settings: unknown) => ipcRenderer.invoke('desktop:save-composer-settings', { accountId, settings }),
  setAccountProxy: (accountId: string, proxyUrl: string | null) =>
    ipcRenderer.invoke('desktop:set-account-proxy', { accountId, proxyUrl }),
  testAccountProxy: (accountId: string, proxyUrl?: string | null) =>
    ipcRenderer.invoke('desktop:test-account-proxy', { accountId, proxyUrl }),
  openProfileBrowser: (accountId: string, destination?: 'groups') =>
    ipcRenderer.invoke('desktop:open-profile-browser', accountId, destination),
  importAccountCookies: (accountId: string, cookieText: string) =>
    ipcRenderer.invoke('desktop:import-account-cookies', { accountId, cookieText }),
  syncProfileFromBrowser: (accountId: string) =>
    ipcRenderer.invoke('desktop:sync-profile-browser', accountId),
  scanGroupsForAccount: (accountId: string | null) =>
    ipcRenderer.invoke('desktop:scan-groups', accountId),
  getRunnerStatus: () => ipcRenderer.invoke('desktop:get-runner-status'),
  getBrowsingStatuses: () => ipcRenderer.invoke('desktop:get-browsing-status'),
  startBrowsing: (accountId: string, options: unknown) => ipcRenderer.invoke('desktop:start-browsing', { accountId, options }),
  stopBrowsing: (accountId: string) => ipcRenderer.invoke('desktop:stop-browsing', accountId),
  setPostDelay: (minutes: number) => ipcRenderer.invoke('desktop:set-post-delay', minutes),
  setGroupsPerBatch: (count: number) => ipcRenderer.invoke('desktop:set-groups-per-batch', count),
  setAntiSpam: (enabled: boolean) => ipcRenderer.invoke('desktop:set-anti-spam', enabled),
  setLoopConfig: (loopEnabled: boolean, loopDelayMinutes: number, taskId?: string | null) =>
    ipcRenderer.invoke('desktop:set-loop-config', { loopEnabled, loopDelayMinutes, taskId }),
  startQueue: (taskId: string, options: Record<string, unknown>) =>
    ipcRenderer.invoke('desktop:start-queue', { taskId, options }),
  stopQueue: () => ipcRenderer.invoke('desktop:stop-queue'),
  clearSafetyLock: () => ipcRenderer.invoke('desktop:clear-safety-lock'),
  getUpdateState: () => ipcRenderer.invoke('desktop:get-update-state'),
  checkForUpdates: () => ipcRenderer.invoke('desktop:check-updates'),
  downloadUpdate: () => ipcRenderer.invoke('desktop:download-update'),
  installUpdate: () => ipcRenderer.invoke('desktop:install-update'),
  onEvent: (cb: (event: any) => void) => {
    const handler = (_e: unknown, payload: any) => cb(payload);
    ipcRenderer.on('desktop:event', handler);
    return () => ipcRenderer.removeListener('desktop:event', handler);
  },
});
