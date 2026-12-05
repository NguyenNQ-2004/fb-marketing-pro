import type { BrowserFacebookProfile, ExtensionSyncStatus, FacebookGroupRead } from './extensionBridge';

export interface AccountBrowserConfig {
  composerSettings?: import('../types/domain').ProfileComposerSettings;
  proxyUrl?: string | null;
  lastTestedIp?: string | null;
  lastTestedAt?: string | null;
  viewportWidth?: number;
  viewportHeight?: number;
}

export interface DesktopUpdateState {
  status: 'idle' | 'checking' | 'available' | 'not-available' | 'downloading' | 'downloaded' | 'error';
  currentVersion: string;
  availableVersion: string | null;
  percent: number | null;
  message: string | null;
}

export interface BrowsingStatus {
  accountId: string;
  options?: { minutes: number; mode: 'feed' | 'videos'; allowLikes: boolean };
  status: 'starting' | 'running' | 'stopping' | 'stopped' | 'completed' | 'error';
  endsAt: number;
  likes: number;
  steps: number;
  message: string;
}

export interface DesktopRunnerEvent {
  type: 'workspace-sync' | 'runner-sync' | 'update-state';
  tasks?: any[];
  accounts?: any[];
  runnerStatus?: ExtensionSyncStatus;
  updateState?: DesktopUpdateState;
}

export interface FbDesktopApi {
  isDesktop: true;
  getAppVersion: () => Promise<string>;
  loadWorkspace: () => Promise<any | null>;
  saveWorkspace: (data: unknown) => Promise<void>;
  saveMediaFile: (
    id: string,
    bytes: Uint8Array,
    meta: { mimeType: string; originalName: string }
  ) => Promise<{ fileUrl: string }>;
  deleteMediaFile: (id: string) => Promise<void>;
  getAccountConfigs: () => Promise<Record<string, AccountBrowserConfig>>;
  saveComposerSettings: (accountId: string, settings: import('../types/domain').ProfileComposerSettings) => Promise<void>;
  setAccountProxy: (accountId: string, proxyUrl: string | null) => Promise<{ ok: boolean; error?: string }>;
  testAccountProxy: (accountId: string, proxyUrl?: string | null) => Promise<{ ok: boolean; ip?: string; error?: string }>;
  openProfileBrowser: (accountId: string, destination?: 'groups') => Promise<{ ok: boolean; profile?: BrowserFacebookProfile | null; error?: string }>;
  importAccountCookies: (
    accountId: string,
    cookieText: string
  ) => Promise<{ ok: boolean; profile?: BrowserFacebookProfile | null; error?: string }>;
  syncProfileFromBrowser: (accountId: string) => Promise<BrowserFacebookProfile | null>;
  scanGroupsForAccount: (
    accountId: string | null
  ) => Promise<{ groups: FacebookGroupRead[]; complete: boolean; profile: BrowserFacebookProfile | null }>;
  getRunnerStatus: () => Promise<ExtensionSyncStatus>;
  getBrowsingStatuses: () => Promise<BrowsingStatus[]>;
  startBrowsing: (accountId: string, options: { minutes: number; mode: 'feed' | 'videos'; allowLikes: boolean }) => Promise<BrowsingStatus>;
  stopBrowsing: (accountId: string) => Promise<void>;
  setPostDelay: (minutes: number) => Promise<void>;
  setGroupsPerBatch: (count: number) => Promise<void>;
  setAntiSpam: (enabled: boolean) => Promise<void>;
  setLoopConfig: (loopEnabled: boolean, loopDelayMinutes: number, taskId?: string | null) => Promise<any>;
  startQueue: (taskId: string, options: Record<string, unknown>) => Promise<void>;
  stopQueue: () => Promise<void>;
  clearSafetyLock: () => Promise<void>;
  getUpdateState: () => Promise<DesktopUpdateState>;
  checkForUpdates: () => Promise<DesktopUpdateState>;
  downloadUpdate: () => Promise<DesktopUpdateState>;
  installUpdate: () => Promise<void>;
  onEvent: (cb: (event: DesktopRunnerEvent) => void) => () => void;
}

export function getDesktopBridge(): FbDesktopApi | null {
  if (typeof window === 'undefined') return null;
  const api = (window as unknown as { fbDesktop?: FbDesktopApi }).fbDesktop;
  return api?.isDesktop ? api : null;
}
