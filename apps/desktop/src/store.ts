import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { PublishingTask, FacebookAccount, Post, MediaAttachment, ProfileComposerSettings } from '@fb-marketing-pro/shared';

export interface AccountBrowserConfig {
  composerSettings?: ProfileComposerSettings;
  proxyUrl?: string | null;
  lastTestedIp?: string | null;
  lastTestedAt?: string | null;
  viewportWidth?: number;
  viewportHeight?: number;
}

export interface DesktopQueueState {
  accountOptions?: Record<string, { minutes: number; antiSpamEnabled: boolean; loopEnabled: boolean; loopDelayMinutes: number }>;
  active: boolean;
  userId: string | null;
  taskId: string | null;
  sourceTaskId: string | null;
  nextDueAt: number | null;
  groupsPerBatch?: number;
  loopEnabled: boolean;
  loopDelayMinutes: number;
  loopRound: number;
  waitingNextRound: boolean;
  lastLoopError: string | null;
  consecutiveFailures: number;
  networkRetries: number;
  parallelTaskIds?: string[];
  accountNextDueAt?: Record<string, number>;
  accountCursor?: string;
}

export interface DesktopSafetyLock {
  locked: boolean;
  reason: 'RESTRICTION' | 'AUTH_REQUIRED' | 'CONSECUTIVE_FAILURES';
  message: string;
  lockedAt: string;
  facebookUid: string | null;
}

export interface DesktopRunnerSettings {
  postDelayMinutes: number;
  groupsPerBatch: number;
  antiSpamEnabled: boolean;
  queue: DesktopQueueState;
  safetyLock: DesktopSafetyLock | null;
}

export interface DesktopWorkspaceData {
  users: any[];
  plans: any[];
  subscriptions: any[];
  accounts: FacebookAccount[];
  pages: any[];
  groups: any[];
  collections: any[];
  collectionItems: any[];
  posts: Post[];
  tasks: PublishingTask[];
  devices: any[];
  orders: any[];
  auditLogs: any[];
}

export const EMPTY_QUEUE: DesktopQueueState = {
  active: false,
  userId: null,
  taskId: null,
  sourceTaskId: null,
  nextDueAt: null,
  groupsPerBatch: 1,
  loopEnabled: false,
  loopDelayMinutes: 10,
  loopRound: 1,
  waitingNextRound: false,
  lastLoopError: null,
  consecutiveFailures: 0,
  networkRetries: 0,
  parallelTaskIds: undefined,
  accountNextDueAt: {},
  accountCursor: undefined,
  accountOptions: {},
};

function atomicWriteJson(filePath: string, data: unknown): void {
  const dir = path.dirname(filePath);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  renameSync(tmpPath, filePath);
}

function readJsonOrNull<T>(filePath: string): T | null {
  try {
    if (!existsSync(filePath)) return null;
    return JSON.parse(readFileSync(filePath, 'utf8')) as T;
  } catch {
    return null;
  }
}

export class DesktopStore {
  readonly baseDir: string;
  readonly workspacePath: string;
  readonly accountConfigsPath: string;
  readonly runnerSettingsPath: string;
  readonly mediaDir: string;
  readonly profilesDir: string;
  private mediaIndexPath: string;
  private mutex: Promise<unknown> = Promise.resolve();

  constructor(userDataDir: string) {
    this.baseDir = userDataDir;
    this.workspacePath = path.join(userDataDir, 'workspace.json');
    this.accountConfigsPath = path.join(userDataDir, 'account-configs.json');
    this.runnerSettingsPath = path.join(userDataDir, 'runner-settings.json');
    this.mediaDir = path.join(userDataDir, 'media');
    this.profilesDir = path.join(userDataDir, 'profiles');
    this.mediaIndexPath = path.join(this.mediaDir, 'index.json');
    for (const dir of [this.baseDir, this.mediaDir, this.profilesDir]) {
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    }
  }

  runExclusive<T>(fn: () => Promise<T> | T): Promise<T> {
    const next = this.mutex.then(fn, fn);
    this.mutex = next.catch(() => {});
    return next;
  }

  loadWorkspace(): DesktopWorkspaceData | null {
    return readJsonOrNull<DesktopWorkspaceData>(this.workspacePath);
  }

  saveWorkspace(data: DesktopWorkspaceData): void {
    atomicWriteJson(this.workspacePath, data);
  }

  getAccountConfigs(): Record<string, AccountBrowserConfig> {
    return readJsonOrNull<Record<string, AccountBrowserConfig>>(this.accountConfigsPath) ?? {};
  }

  setAccountConfig(accountId: string, patch: Partial<AccountBrowserConfig>): AccountBrowserConfig {
    const all = this.getAccountConfigs();
    const cur = all[accountId] ?? {};
    const next: AccountBrowserConfig = { ...cur, ...patch };
    all[accountId] = next;
    atomicWriteJson(this.accountConfigsPath, all);
    return next;
  }

  getProfileDir(accountId: string): string {
    const safeId = accountId.replace(/[^a-zA-Z0-9_-]/g, '_');
    const dir = path.join(this.profilesDir, safeId);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    return dir;
  }

  getCookiesPath(accountId: string): string {
    const safeId = accountId.replace(/[^a-zA-Z0-9_-]/g, '_');
    return path.join(this.profilesDir, `${safeId}-cookies.json`);
  }

  loadAccountCookies(accountId: string): any[] {
    return readJsonOrNull<any[]>(this.getCookiesPath(accountId)) ?? [];
  }

  saveAccountCookies(accountId: string, cookies: any[]): void {
    const fallbackExpiry = Math.floor(Date.now() / 1000) + 90 * 86400;
    const normalized = cookies
      .filter((c) => c && typeof c.name === 'string' && typeof c.value === 'string')
      .map((c) => ({
        name: c.name,
        value: c.value,
        domain: typeof c.domain === 'string' && c.domain ? c.domain : '.facebook.com',
        path: typeof c.path === 'string' && c.path ? c.path : '/',
        expires: typeof c.expires === 'number' && c.expires > 0 ? c.expires : fallbackExpiry,
        httpOnly: Boolean(c.httpOnly),
        secure: c.secure !== false,
        sameSite: c.sameSite === 'Strict' || c.sameSite === 'Lax' || c.sameSite === 'None' ? c.sameSite : 'None',
      }));
    atomicWriteJson(this.getCookiesPath(accountId), normalized);
  }

  getRunnerSettings(): DesktopRunnerSettings {
    const raw = readJsonOrNull<Partial<DesktopRunnerSettings>>(this.runnerSettingsPath);
    const delay = Number(raw?.postDelayMinutes);
    const batch = Number(raw?.groupsPerBatch);
    return {
      postDelayMinutes: Number.isInteger(delay) && delay >= 1 && delay <= 1440 ? delay : 3,
      groupsPerBatch: Number.isFinite(batch) ? Math.max(1, Math.min(10, Math.round(batch))) : 1,
      antiSpamEnabled: raw?.antiSpamEnabled !== false,
      queue: { ...EMPTY_QUEUE, ...(raw?.queue ?? {}) },
      safetyLock: raw?.safetyLock?.locked ? raw.safetyLock : null,
    };
  }

  saveRunnerSettings(patch: Partial<DesktopRunnerSettings>): DesktopRunnerSettings {
    const cur = this.getRunnerSettings();
    const next: DesktopRunnerSettings = {
      ...cur,
      ...patch,
      queue: patch.queue ? { ...cur.queue, ...patch.queue } : cur.queue,
    };
    atomicWriteJson(this.runnerSettingsPath, next);
    return next;
  }

  private getMediaIndex(): Record<string, { fileName: string; mimeType: string; originalName: string }> {
    return readJsonOrNull<Record<string, { fileName: string; mimeType: string; originalName: string }>>(this.mediaIndexPath) ?? {};
  }

  saveMediaFile(
    id: string,
    bytes: Uint8Array,
    meta: { mimeType: string; originalName: string }
  ): { id: string; filePath: string } {
    const ext =
      meta.originalName.match(/\.[a-z0-9]{2,5}$/i)?.[0]?.toLowerCase() ??
      (meta.mimeType === 'image/png'
        ? '.png'
        : meta.mimeType === 'image/webp'
        ? '.webp'
        : meta.mimeType === 'video/mp4'
        ? '.mp4'
        : '.jpg');
    const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '_');
    const fileName = `${safeId}${ext}`;
    const filePath = path.join(this.mediaDir, fileName);
    writeFileSync(filePath, Buffer.from(bytes));
    const idx = this.getMediaIndex();
    idx[id] = { fileName, mimeType: meta.mimeType, originalName: meta.originalName };
    atomicWriteJson(this.mediaIndexPath, idx);
    return { id, filePath };
  }

  getMediaFile(id: string): { filePath: string; mimeType: string; originalName: string } | null {
    const idx = this.getMediaIndex();
    const entry = idx[id];
    if (!entry) return null;
    const filePath = path.join(this.mediaDir, entry.fileName);
    if (!existsSync(filePath)) return null;
    return { filePath, mimeType: entry.mimeType, originalName: entry.originalName };
  }

  readMediaBytes(attachment: MediaAttachment): { bytes: Uint8Array; mimeType: string; originalName: string } | null {
    const info = this.getMediaFile(attachment.id);
    if (!info) return null;
    const buf = readFileSync(info.filePath);
    return {
      bytes: new Uint8Array(buf),
      mimeType: attachment.mimeType || info.mimeType,
      originalName: attachment.originalName || info.originalName,
    };
  }

  deleteMediaFile(id: string): void {
    const idx = this.getMediaIndex();
    const entry = idx[id];
    if (!entry) return;
    const filePath = path.join(this.mediaDir, entry.fileName);
    try {
      if (existsSync(filePath)) unlinkSync(filePath);
    } catch {}
    delete idx[id];
    atomicWriteJson(this.mediaIndexPath, idx);
  }
}
