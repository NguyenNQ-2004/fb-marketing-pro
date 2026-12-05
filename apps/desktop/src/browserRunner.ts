import { randomUUID } from 'node:crypto';
import { chromium, type BrowserContext, type Page } from 'playwright-core';
import {
  deriveTaskStatus,
  hasSpintax,
  normalizeFacebookGroupUrl,
  resolveSpintax,
  shuffleArray,
  type PublishingTask,
  type PublishingTaskItem,
} from '@fb-marketing-pro/shared';
import { findInstalledBrowser } from './chromeFinder';
import { BrowserPages } from './browserPages';
import {
  readFacebookGroupsInPage,
  readFacebookIdentityInPage,
  runFacebookGroupPostInPage,
  type GroupReadItem,
  type IdentityPageResult,
  type SerializedMediaInput,
} from './fbDomScripts';
import { parseProxyInput } from './proxy';
import { checkProxyIp, explainProxyError } from './proxyCheck';
import { BrowsingSessions, type BrowsingOptions } from './browsingSessions';
import { browseFeedInPage } from './feedBrowsingDom';
import { EMPTY_QUEUE, type DesktopQueueState, type DesktopSafetyLock, type DesktopStore } from './store';

export interface DesktopRunnerEvent {
  type: 'workspace-sync' | 'runner-sync';
  tasks?: PublishingTask[];
  accounts?: any[];
  runnerStatus?: ReturnType<DesktopBrowserRunner['getSyncStatus']>;
}

const KNOWN_REASONS = new Set([
  'COMPOSER_UNAVAILABLE',
  'AUTH_REQUIRED',
  'RESTRICTION',
  'MEDIA_FAILED',
  'CONTENT_MISMATCH',
  'SUBMISSION_SENT',
  'DOM_CHANGED',
  'CANCELLED',
  'CONNECTION_LOST',
]);

function parseErrorReason(error: unknown): { reason: string; detail?: string } {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  const idx = raw.indexOf(':');
  if (idx > 0) {
    const code = raw.slice(0, idx).trim();
    const detail = raw.slice(idx + 1).trim();
    if (KNOWN_REASONS.has(code)) return { reason: code, detail: detail || undefined };
  }
  if (KNOWN_REASONS.has(raw.trim())) return { reason: raw.trim() };
  return { reason: 'CONNECTION_LOST', detail: raw.trim() || undefined };
}

function clampGroupsPerBatch(value: unknown, fallback = 1): number {
  if (value === null || value === undefined || value === '') return fallback;
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(1, Math.min(10, Math.round(num)));
}

function computeDelayMs(minutes: number, antiSpam: boolean, minFactor = 0.85, spanFactor = 0.45): number {
  const baseMs = Math.max(1, minutes) * 60000;
  if (!antiSpam) return baseMs;
  return Math.max(60000, Math.round(baseMs * (minFactor + Math.random() * spanFactor)));
}

export class DesktopBrowserRunner {
  private contexts = new Map<string, BrowserContext>();
  private launchingContexts = new Map<string, Promise<BrowserContext>>();
  private browserPages = new BrowserPages();
  private batchStaggerMs = 200;
  private profileWatchers = new Map<string, ReturnType<typeof setInterval>>();
  private queueTimer: ReturnType<typeof setTimeout> | null = null;
  private scheduleTimer: ReturnType<typeof setInterval> | null = null;
  private startupTimer: ReturnType<typeof setTimeout> | null = null;
  private shuttingDown = false;
  private browsing = new BrowsingSessions({
    canStart: (accountId) => {
      const account = this.store.loadWorkspace()?.accounts.find(candidate => candidate.id === accountId);
      if (!account || account.status === 'DISCONNECTED') throw new Error('Hồ sơ không tồn tại hoặc đã ngắt kết nối.');
      if (this.shuttingDown || this.store.getRunnerSettings().queue.active || this.activeAttempts.size) {
        throw new Error('Hãy dừng hàng đợi đăng bài trước khi lướt.');
      }
    },
    open: async (accountId, mode, signal) => {
      const ctx = await this.getOrLaunchContext(accountId);
      const expectedUid = this.store.loadWorkspace()?.accounts.find(account => account.id === accountId)?.facebookUid;
      const checkIdentity = async () => {
        const uid = await this.readCookiesUid(ctx);
        if (!uid) throw new Error('Hãy mở trình duyệt FB và đăng nhập trước khi lướt.');
        if (expectedUid && uid !== expectedUid) throw new Error('Tài khoản đang đăng nhập khác với hồ sơ đã chọn. Hãy kiểm tra lại.');
      };
      await checkIdentity();
      if (signal.aborted) throw new Error('Đã dừng');
      const page = await this.browserPages.createWorkPage(ctx);
      const onAbort = () => { void page.close().catch(() => {}); };
      signal.addEventListener('abort', onAbort, { once: true });
      const close = async () => {
        signal.removeEventListener('abort', onAbort);
        await page.close().catch(() => {});
        await this.persistAuthCookies(ctx, accountId);
      };
      try {
        if (signal.aborted) throw new Error('Đã dừng');
        await page.goto(mode === 'videos' ? 'https://www.facebook.com/watch/' : 'https://www.facebook.com/', { waitUntil: 'domcontentloaded', timeout: 30000 });
        await page.bringToFront();
        let firstStep = true;
        return {
          step: async (like: boolean) => {
            if (page.isClosed()) throw new Error('Cửa sổ lướt đã đóng.');
            if (signal.aborted) throw new Error('Đã dừng');
            await checkIdentity();
            if (!firstStep) {
              // Move the feed after reading/watching the current viewport.
              await page.mouse.wheel(0, 560);
              await page.waitForTimeout(600);
            }
            firstStep = false;
            return page.evaluate(browseFeedInPage, like);
          },
          close,
        };
      } catch (error) {
        await close();
        throw error;
      }
    },
  });
  private activeAttempts = new Map<string, { itemId: string; taskId: string; cancelled: boolean; page?: Page; facebookUid?: string }>();
  private finalizingTasks = new Set<string>();
  private get activeAttempt() { return this.activeAttempts.values().next().value ?? null; }
  private activeAccountId: string | null = null;
  private lastProfileSnapshot: (IdentityPageResult & { accountId: string }) | null = null;
  private lastSyncMeta = {
    syncedAt: null as string | null,
    readCount: 0,
    lastError: null as string | null,
  };

  constructor(
    private readonly store: DesktopStore,
    private readonly onEvent: (event: DesktopRunnerEvent) => void
  ) {
    this.scheduleTimer = setInterval(() => {
      void this.tickScheduledTasks().catch(() => {});
    }, 15000);
    // Resume pending queue on startup if one was active
    this.startupTimer = setTimeout(() => {
      void this.resumeQueueIfDue().catch(() => {});
    }, 2000);
  }

  getSyncStatus() {
    const settings = this.store.getRunnerSettings();
    const acct = this.activeAccountId
      ? this.store.loadWorkspace()?.accounts.find((a) => a.id === this.activeAccountId) ?? null
      : null;
    return {
      syncedAt: this.lastSyncMeta.syncedAt,
      readCount: this.lastSyncMeta.readCount,
      insertedCount: 0,
      updatedCount: 0,
      skippedCount: 0,
      complete: true,
      lastError: this.lastSyncMeta.lastError,
      facebookProfileName: this.lastProfileSnapshot?.displayName ?? acct?.displayName ?? null,
      facebookAccountId: this.activeAccountId,
      postDelayMinutes: settings.postDelayMinutes,
      groupsPerBatch: settings.groupsPerBatch,
      antiSpamEnabled: settings.antiSpamEnabled,
      extensionVersion: null,
      queue: settings.queue,
      safetyLock: settings.safetyLock,
      activeAccountIds: [...new Set([...this.activeAttempts.values()].map(a => this.store.loadWorkspace()?.tasks.find(task => task.id === a.taskId)?.facebookAccountId).filter(Boolean))],
    };
  }

  private getAttemptKey(taskId: string, itemId: string, batchSize: number): string {
    return batchSize > 1 ? `${taskId}:${itemId}` : taskId;
  }

  private hasActiveAttemptsForTask(taskId: string): boolean {
    return [...this.activeAttempts.values()].some((attempt) => attempt.taskId === taskId);
  }

  private hasTaskActiveOrFinalizing(taskId: string): boolean {
    return (
      this.hasActiveAttemptsForTask(taskId) ||
      this.finalizingTasks.has(taskId) ||
      [...this.finalizingTasks].some((key) => key.startsWith(`${taskId}:`))
    );
  }

  private emitRunnerStatus() {
    this.onEvent({ type: 'runner-sync', runnerStatus: this.getSyncStatus() });
  }

  private async getOrLaunchContext(accountId: string | null): Promise<BrowserContext> {
    const key = accountId || '__default__';
    const existing = this.contexts.get(key);
    if (existing) {
      try {
        existing.pages();
        return existing;
      } catch {
        this.contexts.delete(key);
      }
    }
    const inflight = this.launchingContexts.get(key);
    if (inflight) return inflight;

    const launchPromise = (async () => {
      const browserBin = findInstalledBrowser();
      if (!browserBin) {
        throw new Error('Không tìm thấy Google Chrome trên máy tính. Vui lòng cài Google Chrome rồi mở lại trình duyệt đăng nhập.');
      }

      const cfg = accountId ? this.store.getAccountConfigs()[accountId] : undefined;
      const proxy = cfg?.proxyUrl ? parseProxyInput(cfg.proxyUrl) : null;
      const profileDir = this.store.getProfileDir(key);

      const ctx = await chromium.launchPersistentContext(profileDir, {
        executablePath: browserBin.executablePath,
        headless: false,
        ...(proxy
          ? {
              proxy: {
                server: proxy.server,
                ...(proxy.username ? { username: proxy.username } : {}),
                ...(proxy.password ? { password: proxy.password } : {}),
              },
            }
          : {}),
        viewport: {
          width: cfg?.viewportWidth ?? 1280,
          height: cfg?.viewportHeight ?? 800,
        },
        args: [
          '--disable-blink-features=AutomationControlled',
          '--webrtc-ip-handling-policy=disable_non_proxied_udp',
          '--no-first-run',
          '--no-default-browser-check',
        ],
      });

      this.browserPages.rememberStartupTab(ctx);
      const savedCookies = this.store.loadAccountCookies(key);
      if (savedCookies.length > 0) {
        const currentCookies = await ctx.cookies('https://www.facebook.com').catch(() => []);
        if (!currentCookies.some((c) => c.name === 'c_user' && c.value && c.value !== '0')) {
          await ctx.addCookies(savedCookies).catch(() => {});
        }
      }

      ctx.on('close', () => {
        if (this.contexts.get(key) === ctx) {
          this.contexts.delete(key);
        }
      });

      this.contexts.set(key, ctx);
      return ctx;
    })();

    this.launchingContexts.set(key, launchPromise);
    try {
      return await launchPromise;
    } finally {
      if (this.launchingContexts.get(key) === launchPromise) {
        this.launchingContexts.delete(key);
      }
    }
  }

  private async persistAuthCookies(ctx: BrowserContext, accountId: string | null): Promise<void> {
    try {
      const key = accountId || '__default__';
      const cookies = await ctx.cookies('https://www.facebook.com');
      if (cookies.some((c) => c.name === 'c_user' && /^\d+$/.test(c.value) && c.value !== '0')) {
        this.store.saveAccountCookies(key, cookies);
      }
    } catch {}
  }

  async importAccountCookies(
    accountId: string,
    rawInput: string
  ): Promise<{ ok: boolean; profile?: IdentityPageResult | null; error?: string }> {
    const trimmed = rawInput.trim();
    if (!trimmed) return { ok: false, error: 'Vui lòng dán chuỗi Cookie Facebook.' };
    const fallbackExpiry = Math.floor(Date.now() / 1000) + 90 * 86400;
    let parsed: any[] = [];
    if (trimmed.startsWith('[')) {
      try {
        const arr = JSON.parse(trimmed);
        if (Array.isArray(arr)) {
          parsed = arr
            .filter((c) => c && typeof c.name === 'string' && typeof c.value === 'string')
            .map((c) => ({
              name: c.name.trim(),
              value: c.value,
              domain: typeof c.domain === 'string' && c.domain ? c.domain : '.facebook.com',
              path: typeof c.path === 'string' && c.path ? c.path : '/',
              expires: typeof c.expirationDate === 'number' && c.expirationDate > 0 ? c.expirationDate : typeof c.expires === 'number' && c.expires > 0 ? c.expires : fallbackExpiry,
              httpOnly: Boolean(c.httpOnly),
              secure: c.secure !== false,
              sameSite: 'None' as const,
            }));
        }
      } catch {
        return { ok: false, error: 'JSON Cookie không hợp lệ.' };
      }
    } else {
      parsed = trimmed
        .split(';')
        .map((part) => part.trim())
        .filter(Boolean)
        .map((part) => {
          const eq = part.indexOf('=');
          if (eq <= 0) return null;
          return {
            name: part.slice(0, eq).trim(),
            value: part.slice(eq + 1).trim(),
            domain: '.facebook.com',
            path: '/',
            expires: fallbackExpiry,
            httpOnly: false,
            secure: true,
            sameSite: 'None' as const,
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x && x.name));
    }
    const cUser = parsed.find((c) => c.name === 'c_user' && /^\d+$/.test(c.value) && c.value !== '0');
    const xs = parsed.find((c) => c.name === 'xs' && c.value.length > 0);
    if (!cUser || !xs) {
      return { ok: false, error: 'Cookie thiếu trường bắt buộc c_user hoặc xs của Facebook.' };
    }
    this.store.saveAccountCookies(accountId, parsed);
    const ctx = await this.getOrLaunchContext(accountId);
    await ctx.addCookies(this.store.loadAccountCookies(accountId));
    const profile = await this.syncProfileFromBrowser(accountId).catch(() => null);
    return { ok: true, profile };
  }

  async closeAccountBrowser(accountId: string): Promise<void> {
    await this.browsing.stop(accountId);
    const key = accountId || '__default__';
    const ctx = this.contexts.get(key);
    if (ctx) {
      await this.persistAuthCookies(ctx, accountId);
      this.contexts.delete(key);
      await ctx.close().catch(() => {});
    }
  }

  async testProxy(accountId: string, overrideProxyUrl?: string | null): Promise<{ ok: boolean; ip?: string; error?: string }> {
    const browserBin = findInstalledBrowser();
    if (!browserBin) return { ok: false, error: 'Không tìm thấy Google Chrome trên máy tính. Vui lòng cài Google Chrome rồi thử lại.' };
    const cfg = this.store.getAccountConfigs()[accountId];
    const raw = overrideProxyUrl !== undefined ? overrideProxyUrl : cfg?.proxyUrl;
    let parsed;
    try {
      parsed = parseProxyInput(raw);
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Proxy không hợp lệ.' };
    }
    let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
    try {
      browser = await chromium.launch({
        executablePath: browserBin.executablePath,
        headless: true,
        ...(parsed
          ? {
              proxy: {
                server: parsed.server,
                ...(parsed.username ? { username: parsed.username } : {}),
                ...(parsed.password ? { password: parsed.password } : {}),
              },
            }
          : {}),
      });
      const page = await browser.newPage();
      let ip: string;
      try {
        ip = await checkProxyIp(async (url) => {
          const response = await page.goto(url, { timeout: 15000, waitUntil: 'domcontentloaded' });
          return { status: response?.status() ?? 0, body: await response?.text() ?? '' };
        });
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : explainProxyError(error) };
      }
      this.store.setAccountConfig(accountId, {
        ...(overrideProxyUrl !== undefined ? { proxyUrl: parsed?.normalized ?? null } : {}),
        lastTestedIp: ip,
        lastTestedAt: new Date().toISOString(),
      });
      return { ok: true, ip };
    } catch (err) {
      return {
        ok: false,
        error: explainProxyError(err),
      };
    } finally {
      await browser?.close().catch(() => {});
    }
  }

  getBrowsingStatuses() { return this.browsing.getStatuses(); }
  startBrowsing(accountId: string, options: BrowsingOptions) { return this.browsing.start(accountId, options); }
  async stopBrowsing(accountId: string) { await this.browsing.stop(accountId); }

  private async readCookiesUid(ctx: BrowserContext): Promise<string | null> {
    try {
      const cookies = await ctx.cookies('https://www.facebook.com');
      const cUser = cookies.find((c) => c.name === 'c_user' && /^\d+$/.test(c.value) && c.value !== '0');
      return cUser?.value ?? null;
    } catch {
      return null;
    }
  }

  async openProfileBrowser(accountId: string, destination?: 'groups'): Promise<{ ok: boolean; profile?: IdentityPageResult | null; error?: string }> {
    try {
      this.activeAccountId = accountId;
      const ctx = await this.getOrLaunchContext(accountId);
      const page = ctx.pages()[0] ?? (await ctx.newPage());
      await page.bringToFront().catch(() => {});
      const curUrl = page.url();
      if (destination === 'groups' || !curUrl || curUrl === 'about:blank' || !curUrl.includes('facebook.com')) {
        await page.goto(destination === 'groups' ? 'https://www.facebook.com/groups/joins/' : 'https://www.facebook.com/', { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
      }

      // Watch for login completion (c_user cookie appears) and auto-sync real profile name/avatar.
      let autoSyncedUid: string | null = null;
      let syncing = false;
      let nextSyncAt = 0;
      const previousWatcher = this.profileWatchers.get(accountId);
      if (previousWatcher) clearInterval(previousWatcher);
      const watcher = setInterval(() => {
        if (syncing) return;
        syncing = true;
        void (async () => {
          try {
            ctx.pages();
          } catch {
            clearInterval(watcher);
            return;
          }
          const uid = await this.readCookiesUid(ctx);
          if (uid) {
            await this.persistAuthCookies(ctx, accountId);
          }
          if (uid && uid !== autoSyncedUid && Date.now() >= nextSyncAt) {
            nextSyncAt = Date.now() + 30000;
            const profile = await this.syncProfileFromBrowser(accountId).catch(() => null);
            if (profile?.avatarUrl && !/^facebook(?: #\d+)?$/i.test(profile.displayName)) {
              autoSyncedUid = uid;
            }
          }
        })().catch(() => {}).finally(() => { syncing = false; });
      }, 3000);
      this.profileWatchers.set(accountId, watcher);
      ctx.once('close', () => {
        clearInterval(watcher);
        if (this.profileWatchers.get(accountId) === watcher) this.profileWatchers.delete(accountId);
      });

      const profile = await this.syncProfileFromBrowser(accountId).catch(() => null);
      return { ok: true, profile };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Không mở được trình duyệt hồ sơ.' };
    }
  }

  private async tryReadIdentity(identity: IdentityPageResult, accountId: string): Promise<IdentityPageResult | null> {
    try {
      const resolvedUid = identity.facebookUid;
      if (identity && accountId) {
        const merged: IdentityPageResult = { ...identity, facebookUid: resolvedUid };
        this.lastProfileSnapshot = { ...merged, accountId };
        await this.store.runExclusive(async () => {
          const ws = this.store.loadWorkspace();
          if (!ws) return;
          const idx = ws.accounts.findIndex((a) => a.id === accountId);
          if (idx >= 0) {
            const nextName =
              identity.displayName && !/^facebook(?: #\d+)?$/i.test(identity.displayName.trim())
                ? identity.displayName
                : ws.accounts[idx].displayName;
            ws.accounts[idx] = {
              ...ws.accounts[idx],
              displayName: nextName,
              facebookUid: resolvedUid ?? ws.accounts[idx].facebookUid,
              avatarUrl: identity.avatarUrl ?? ws.accounts[idx].avatarUrl,
              status: 'UNVERIFIED',
              lastConnectedAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            };
            this.store.saveWorkspace(ws);
            this.onEvent({ type: 'workspace-sync', accounts: ws.accounts });
          }
        });
        return merged;
      }
      return identity;
    } catch {
      return null;
    }
  }

  async syncProfileFromBrowser(accountId: string): Promise<IdentityPageResult | null> {
    this.activeAccountId = accountId;
    const ctx = await this.getOrLaunchContext(accountId);
    const cookieUid = await this.readCookiesUid(ctx);
    if (!cookieUid) {
      const page = ctx.pages().find(candidate => candidate.url().startsWith('https://www.facebook.com/'))
        ?? await this.browserPages.createWorkPage(ctx);
      if (page.url() === 'about:blank') {
        await page.goto('https://www.facebook.com/', { waitUntil: 'domcontentloaded', timeout: 30000 });
      }
      this.emitRunnerStatus();
      return null;
    }
    await this.persistAuthCookies(ctx, accountId);
    // Read the already loaded home/profile first, where the signed-in user's
    // own link is often available even when a new profile tab loads slowly.
    let best: IdentityPageResult | null = null;
    for (const existingPage of ctx.pages()) {
      if (!/^https:\/\/www\.facebook\.com\//.test(existingPage.url())) continue;
      const current = await existingPage.evaluate(readFacebookIdentityInPage, cookieUid).catch(() => null);
      if (current && !/^facebook(?: #\d+)?$/i.test(current.displayName)) {
        best = current;
        if (current.avatarUrl) {
          await this.tryReadIdentity(current, accountId);
          this.emitRunnerStatus();
          return current;
        }
      }
    }
    const targetUrl = `https://www.facebook.com/profile.php?id=${cookieUid}`;
    const page = await this.browserPages.createWorkPage(ctx);
    try {
      await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
      for (let i = 0; i < 30; i++) {
        await page.waitForTimeout(500);
        const cur: IdentityPageResult | null = await page.evaluate(readFacebookIdentityInPage, cookieUid).catch(() => null);
        if (cur) {
          best = {
            ...cur,
            displayName: /^facebook(?: #\d+)?$/i.test(cur.displayName) ? best?.displayName ?? cur.displayName : cur.displayName,
            avatarUrl: cur.avatarUrl ?? best?.avatarUrl ?? null,
            facebookUid: cookieUid,
          };
          if (cur.avatarUrl && !/^facebook #\d+$/i.test(cur.displayName) && !/^facebook$/i.test(cur.displayName)) {
            break;
          }
        }
      }
      if (best) {
        await this.tryReadIdentity(best, accountId);
      }
      this.emitRunnerStatus();
      return best;
    } finally {
      await page.close().catch(() => {});
    }
  }

  async scanGroups(accountId: string | null): Promise<{ groups: GroupReadItem[]; complete: boolean; profile: IdentityPageResult | null }> {
    this.activeAccountId = accountId;
    const ctx = await this.getOrLaunchContext(accountId);
    const page = await this.browserPages.createWorkPage(ctx);
    try {
      await page.goto('https://www.facebook.com/groups/joins/', { waitUntil: 'domcontentloaded', timeout: 35000 });
      await page.waitForFunction(() =>
        /login|checkpoint|challenge/i.test(location.pathname) ||
        document.querySelector('[role="main"] a[href*="/groups/"]') !== null,
        undefined, { timeout: 15000 }
      ).catch(() => {});
      if (/login|checkpoint|challenge/i.test(page.url())) {
        throw new Error('Hồ sơ này chưa đăng nhập Facebook. Hãy bấm "Mở trình duyệt FB" để đăng nhập trước.');
      }
      await this.persistAuthCookies(ctx, accountId);
      const res = await page.evaluate(readFacebookGroupsInPage);
      // A groups page title/heading is not the account's identity.
      const profile = accountId ? await this.syncProfileFromBrowser(accountId).catch(() => null) : null;
      this.lastSyncMeta = { syncedAt: new Date().toISOString(), readCount: res.groups.length, lastError: null };
      this.emitRunnerStatus();
      return { groups: res.groups, complete: res.complete, profile };
    } catch (err) {
      this.lastSyncMeta = {
        ...this.lastSyncMeta,
        lastError: err instanceof Error ? err.message : 'Quét nhóm thất bại.',
      };
      this.emitRunnerStatus();
      throw err;
    } finally {
      await page.close().catch(() => {});
    }
  }

  async setPostDelay(minutes: number): Promise<void> {
    const safe = Number.isInteger(minutes) && minutes >= 1 && minutes <= 1440 ? minutes : 3;
    this.store.saveRunnerSettings({ postDelayMinutes: safe });
    this.emitRunnerStatus();
  }

  async setGroupsPerBatch(count: number): Promise<void> {
    const safe = clampGroupsPerBatch(count, 1);
    const cur = this.store.getRunnerSettings();
    this.store.saveRunnerSettings({
      groupsPerBatch: safe,
      ...(cur.queue.active && !cur.queue.parallelTaskIds?.length
        ? { queue: { ...cur.queue, groupsPerBatch: safe } }
        : {}),
    });
    this.emitRunnerStatus();
  }

  async setAntiSpam(enabled: boolean): Promise<void> {
    this.store.saveRunnerSettings({ antiSpamEnabled: enabled });
    this.emitRunnerStatus();
  }

  async setLoopConfig(loopEnabled: boolean, loopDelayMinutes: number, taskId?: string | null): Promise<DesktopQueueState> {
    const cur = this.store.getRunnerSettings();
    if (loopEnabled && cur.safetyLock?.locked) {
      throw new Error(`Đang bật khóa an toàn chống spam: ${cur.safetyLock.message}`);
    }
    const safeLoop = Number.isInteger(loopDelayMinutes) && loopDelayMinutes >= 1 && loopDelayMinutes <= 1440 ? loopDelayMinutes : cur.queue.loopDelayMinutes;
    if (!loopEnabled && cur.queue.waitingNextRound) {
      const cleared: DesktopQueueState = { ...EMPTY_QUEUE };
      this.clearQueueTimer();
      this.store.saveRunnerSettings({ queue: cleared });
      this.emitRunnerStatus();
      return cleared;
    }
    const nextQueue: DesktopQueueState = {
      ...cur.queue,
      loopEnabled,
      loopDelayMinutes: safeLoop,
      ...(taskId ? { taskId, sourceTaskId: taskId } : {}),
      ...(loopEnabled ? { lastLoopError: null } : {}),
    };
    this.store.saveRunnerSettings({ queue: nextQueue });
    this.emitRunnerStatus();
    return nextQueue;
  }

  async clearSafetyLock(): Promise<void> {
    const cur = this.store.getRunnerSettings();
    this.store.saveRunnerSettings({
      safetyLock: null,
      queue: { ...cur.queue, lastLoopError: null, consecutiveFailures: 0 },
    });
    this.emitRunnerStatus();
  }

  private clearQueueTimer() {
    if (this.queueTimer) {
      clearTimeout(this.queueTimer);
      this.queueTimer = null;
    }
  }

  private scheduleNextTick(atMs: number) {
    this.clearQueueTimer();
    const waitMs = Math.max(250, atMs - Date.now());
    this.queueTimer = setTimeout(() => {
      void this.resumeQueueIfDue().catch(() => {});
    }, waitMs);
  }

  async stopQueue(): Promise<void> {
    this.clearQueueTimer();
    this.cancelActiveAttempts();
    const settings = this.store.getRunnerSettings();
    const queue = settings.queue;
    this.store.saveRunnerSettings({
      queue: {
        ...EMPTY_QUEUE,
        groupsPerBatch: queue.groupsPerBatch ?? settings.groupsPerBatch,
        parallelTaskIds: queue.parallelTaskIds,
        taskId: queue.taskId,
        accountOptions: queue.accountOptions,
        loopEnabled: queue.parallelTaskIds?.length ? queue.loopEnabled : false,
        loopDelayMinutes: queue.loopDelayMinutes,
      },
    });
    this.emitRunnerStatus();
  }

  private cancelActiveAttempts(): void {
    for (const attempt of this.activeAttempts.values()) {
      attempt.cancelled = true;
      void attempt.page?.evaluate(() => { (window as any).__fbPostProCancelled = true; }).catch(() => {});
    }
  }

  async startQueue(
    taskId: string,
    options: { minutes?: number; groupsPerBatch?: number; loopEnabled?: boolean; loopDelayMinutes?: number; antiSpamEnabled?: boolean; parallelTaskIds?: string[]; accountOptions?: import('./store').DesktopQueueState['accountOptions'] } = {}
  ): Promise<void> {
    const cur = this.store.getRunnerSettings();
    if (cur.safetyLock?.locked) {
      throw new Error(`Đang bật khóa an toàn chống spam: ${cur.safetyLock.message}`);
    }
    if (this.activeAttempt || this.finalizingTasks.size) throw new Error('Một lượt đăng đang chạy hoặc đang hoàn tất. Hãy chờ dừng xong.');
    if (cur.queue.active && cur.queue.taskId !== taskId) throw new Error('Hãy dừng hàng đợi đang chạy trước khi bắt đầu lượt khác.');

    if (options.minutes !== undefined && Number.isInteger(options.minutes) && options.minutes >= 1 && options.minutes <= 1440) {
      this.store.saveRunnerSettings({ postDelayMinutes: options.minutes });
    }
    if (options.groupsPerBatch !== undefined) {
      this.store.saveRunnerSettings({ groupsPerBatch: clampGroupsPerBatch(options.groupsPerBatch, cur.groupsPerBatch) });
    }
    if (options.antiSpamEnabled !== undefined) {
      this.store.saveRunnerSettings({ antiSpamEnabled: options.antiSpamEnabled });
    }

    const ws = this.store.loadWorkspace();
    const task = ws?.tasks.find((t) => t.id === taskId);
    if (!task || task.executionMode !== 'MANUAL_GROUP') {
      throw new Error('Không tìm thấy tác vụ nhóm phù hợp.');
    }
    const parallelTaskIds = options.parallelTaskIds ??
      (cur.queue.parallelTaskIds?.includes(taskId) ? cur.queue.parallelTaskIds : undefined);
    const accountOptions = options.accountOptions ?? (parallelTaskIds ? cur.queue.accountOptions : {}) ?? {};
    for (const [id, config] of Object.entries(accountOptions)) {
      if (!parallelTaskIds?.includes(id) || !Number.isInteger(config.minutes) || config.minutes < 1 || config.minutes > 1440 ||
        typeof config.antiSpamEnabled !== 'boolean' || typeof config.loopEnabled !== 'boolean' ||
        !Number.isInteger(config.loopDelayMinutes) || config.loopDelayMinutes < 1 || config.loopDelayMinutes > 1440) throw Error('Cấu hình giãn cách hoặc lặp của hồ sơ không hợp lệ.');
    }
    if (parallelTaskIds?.length) {
      if (parallelTaskIds.length < 2 || parallelTaskIds.length > 10 || new Set(parallelTaskIds).size !== parallelTaskIds.length || !parallelTaskIds.includes(taskId)) {
        throw new Error('Chọn từ 2 đến 10 tài khoản khác nhau cho lượt đăng song song.');
      }
      const accountIds = new Set<string>();
      const facebookUids = new Set<string>();
      for (const id of parallelTaskIds) {
        const member = ws!.tasks.find(candidate => candidate.id === id);
        const account = ws!.accounts.find(candidate => candidate.id === member?.facebookAccountId);
        if (!member || member.userId !== task.userId || member.executionMode !== 'MANUAL_GROUP' || member.scheduledAt ||
          !account || account.userId !== task.userId || account.connectionType !== 'MANUAL_PROFILE' || account.status === 'DISCONNECTED' || accountIds.has(account.id)) {
          throw new Error('Mỗi tác vụ đăng song song phải thuộc một hồ sơ Facebook riêng đang kết nối.');
        }
        accountIds.add(account.id);
        if (account.facebookUid && facebookUids.has(account.facebookUid)) throw new Error('Hai hồ sơ đang dùng cùng tài khoản Facebook. Hãy chọn các tài khoản khác nhau.');
        if (account.facebookUid) facebookUids.add(account.facebookUid);
        for (const item of member.items) {
          const group = ws!.groups.find(candidate => candidate.id === item.groupId);
          if (!group || group.facebookAccountId !== account.id) throw new Error('Nhóm đăng song song phải thuộc đúng hồ sơ đã chọn.');
          if (!normalizeFacebookGroupUrl(group.groupUrl)) throw new Error('Đường dẫn nhóm không hợp lệ.');
        }
      }
    }
    if (['PAUSED', 'CANCELLED', 'SCHEDULED'].includes(task.status)) throw new Error('Tác vụ đang dừng hoặc chờ lịch. Hãy tiếp tục tác vụ trước.');
    const candidate = task.items.find((i) => ['PENDING', 'WAITING_CONFIRMATION'].includes(i.status));
    if (!candidate) {
      throw new Error('Không có mục nào đang chờ thực thi cho tác vụ này.');
    }

    this.activeAccountId = task.facebookAccountId ?? null;
    const latest = this.store.getRunnerSettings();
    const loopEnabled = options.loopEnabled !== undefined ? options.loopEnabled : parallelTaskIds?.length ? false : latest.queue.loopEnabled;
    const loopDelayMinutes =
      options.loopDelayMinutes !== undefined && Number.isInteger(options.loopDelayMinutes) && options.loopDelayMinutes >= 1
        ? options.loopDelayMinutes
        : latest.queue.loopDelayMinutes;

    const nextQueue: DesktopQueueState = {
      active: true,
      userId: task.userId,
      taskId: task.id,
      sourceTaskId: task.id,
      nextDueAt: null,
      groupsPerBatch: parallelTaskIds?.length ? 1 : clampGroupsPerBatch(options.groupsPerBatch ?? latest.groupsPerBatch, 1),
      loopEnabled,
      loopDelayMinutes,
      loopRound: latest.queue.taskId === task.id ? latest.queue.loopRound : 1,
      waitingNextRound: false,
      lastLoopError: null,
      consecutiveFailures: 0,
      networkRetries: 0,
      parallelTaskIds,
      accountNextDueAt: {},
      accountCursor: undefined,
      accountOptions,
    };
    this.store.saveRunnerSettings({ queue: nextQueue });
    await this.browsing.stopAll();
    if (!this.store.getRunnerSettings().queue.active || this.shuttingDown) return;
    this.emitRunnerStatus();
    if (parallelTaskIds?.length) this.dispatchAccountQueue();
    else this.dispatchSingleTaskBatch(task.id);
  }

  private dispatchSingleTaskBatch(taskId: string): void {
    if (this.shuttingDown) return;
    this.clearQueueTimer();
    const settings = this.store.getRunnerSettings();
    const qState = settings.queue;
    if (!qState.active || qState.parallelTaskIds?.length || qState.taskId !== taskId || settings.safetyLock?.locked) return;
    if (qState.nextDueAt && Date.now() < qState.nextDueAt) {
      this.scheduleNextTick(qState.nextDueAt);
      return;
    }
    if (this.hasTaskActiveOrFinalizing(taskId)) return;

    const ws = this.store.loadWorkspace();
    const task = ws?.tasks.find((t) => t.id === taskId && !['PAUSED', 'CANCELLED', 'COMPLETED', 'FAILED', 'SCHEDULED'].includes(t.status));
    if (!task) {
      this.store.saveRunnerSettings({ queue: { ...EMPTY_QUEUE, groupsPerBatch: qState.groupsPerBatch ?? settings.groupsPerBatch } });
      this.emitRunnerStatus();
      return;
    }

    const batchSize = clampGroupsPerBatch(qState.groupsPerBatch ?? settings.groupsPerBatch, 1);
    const pendingItems = task.items
      .filter((i) => ['PENDING', 'WAITING_CONFIRMATION'].includes(i.status))
      .slice(0, batchSize);
    if (!pendingItems.length) {
      this.store.saveRunnerSettings({ queue: { ...EMPTY_QUEUE, groupsPerBatch: batchSize } });
      this.emitRunnerStatus();
      return;
    }

    this.store.saveRunnerSettings({
      queue: {
        ...qState,
        active: true,
        taskId: task.id,
        sourceTaskId: task.id,
        groupsPerBatch: batchSize,
        nextDueAt: null,
        waitingNextRound: false,
      },
    });
    this.emitRunnerStatus();

    pendingItems.forEach((item, idx) => {
      const staggerMs = pendingItems.length > 1 && idx > 0 ? idx * this.batchStaggerMs : 0;
      const attemptKey = this.getAttemptKey(task.id, item.id, batchSize);
      void this.executeItem(task.id, item.id, attemptKey, staggerMs);
    });
  }

  private dispatchAccountQueue(): void {
    if (this.shuttingDown) return;
    this.clearQueueTimer();
    const settings = this.store.getRunnerSettings();
    let queue = settings.queue;
    if (!queue.active || !queue.parallelTaskIds?.length || settings.safetyLock?.locked) return;
    const workspace = this.store.loadWorkspace();
    const ids = queue.parallelTaskIds;
    if (queue.waitingNextRound) {
      if (queue.nextDueAt) this.scheduleNextTick(queue.nextDueAt);
      return;
    }
    const start = queue.accountCursor ? ids.indexOf(queue.accountCursor) + 1 : 0;
    for (let offset = 0; offset < ids.length && this.activeAttempts.size < 2; offset++) {
      const task = workspace?.tasks.find(candidate => candidate.id === ids[(start + offset) % ids.length]);
      if (!task || this.activeAttempts.has(task.id) || this.finalizingTasks.has(task.id) || ['PAUSED', 'CANCELLED', 'COMPLETED', 'FAILED', 'SCHEDULED'].includes(task.status)) continue;
      if ((queue.accountNextDueAt?.[task.id] ?? 0) > Date.now()) continue;
      const item = task.items.find(candidate => ['PENDING', 'WAITING_CONFIRMATION'].includes(candidate.status));
      if (!item) continue;
      queue = { ...queue, taskId: task.id, sourceTaskId: task.id, accountCursor: task.id, nextDueAt: null };
      this.store.saveRunnerSettings({ queue });
      void this.executeItem(task.id, item.id);
    }
    const pending = (workspace?.tasks ?? []).filter(task => ids.includes(task.id) &&
      !['PAUSED', 'CANCELLED', 'COMPLETED', 'FAILED', 'SCHEDULED'].includes(task.status) &&
      !this.activeAttempts.has(task.id) && !this.finalizingTasks.has(task.id) && task.items.some(item => ['PENDING', 'WAITING_CONFIRMATION'].includes(item.status)));
    if (!pending.length && !this.activeAttempts.size && !this.finalizingTasks.size) {
      const sources = ids.map(id => workspace?.tasks.find(task => task.id === id));
      const canRepeat = queue.loopEnabled && sources.every(task => task && !['PAUSED', 'CANCELLED'].includes(task.status) && task.items.some(item => ['NEEDS_REVIEW', 'SUCCESS'].includes(item.status)));
      if (canRepeat) {
        const nextDueAt = Date.now() + computeDelayMs(queue.loopDelayMinutes, false);
        this.store.saveRunnerSettings({ queue: { ...queue, waitingNextRound: true, taskId: null, nextDueAt, loopRound: queue.loopRound + 1 } });
        this.scheduleNextTick(nextDueAt);
      } else this.store.saveRunnerSettings({ queue: { ...EMPTY_QUEUE, parallelTaskIds: ids } });
    } else if (pending.length && this.activeAttempts.size < 2) {
      const nextDueAt = Math.min(...pending.map(task => queue.accountNextDueAt?.[task.id] ?? 0));
      this.store.saveRunnerSettings({ queue: { ...queue, nextDueAt } });
      this.scheduleNextTick(nextDueAt);
    }
    this.emitRunnerStatus();
  }

  private async resumeQueueIfDue(): Promise<void> {
    if (this.shuttingDown) return;
    const settings = this.store.getRunnerSettings();
    const qState = settings.queue;
    if (!qState.active) return;
    if (settings.safetyLock?.locked) {
      this.store.saveRunnerSettings({ queue: { ...EMPTY_QUEUE, lastLoopError: settings.safetyLock.message } });
      this.emitRunnerStatus();
      return;
    }
    if (qState.nextDueAt && Date.now() < qState.nextDueAt) {
      this.scheduleNextTick(qState.nextDueAt);
      return;
    }
    if (qState.parallelTaskIds?.length) {
      if (qState.waitingNextRound) {
        const nextTasks: PublishingTask[] = [];
        for (const id of qState.parallelTaskIds) {
          const cloned = await this.cloneTaskForNextRound(id, qState.accountOptions?.[id]?.antiSpamEnabled, `parallel-round-${id}-${qState.loopRound}`);
          if (!cloned) {
            this.store.saveRunnerSettings({ queue: { ...EMPTY_QUEUE, parallelTaskIds: qState.parallelTaskIds, lastLoopError: 'Không thể tạo đủ tác vụ cho vòng mới. Hãy kiểm tra các hồ sơ và nhóm.' } });
            this.emitRunnerStatus(); return;
          }
          nextTasks.push(cloned);
        }
        const latest = this.store.getRunnerSettings().queue;
        if (!latest.active || !latest.waitingNextRound || latest.loopRound !== qState.loopRound) return;
        this.store.saveRunnerSettings({ queue: { ...latest, parallelTaskIds: nextTasks.map(task => task.id), taskId: nextTasks[0].id, sourceTaskId: nextTasks[0].id, waitingNextRound: false, nextDueAt: null, accountNextDueAt: {}, accountCursor: undefined,
          accountOptions: Object.fromEntries(nextTasks.flatMap((task, index) => qState.accountOptions?.[qState.parallelTaskIds![index]] ? [[task.id, qState.accountOptions[qState.parallelTaskIds![index]]]] : [])) } });
        this.dispatchAccountQueue(); return;
      }
      await this.store.runExclusive(async () => {
        const workspace = this.store.loadWorkspace();
        if (!workspace) return;
        let changed = false;
        for (const task of workspace.tasks) {
          if (!qState.parallelTaskIds!.includes(task.id) || this.activeAttempts.has(task.id)) continue;
          for (const item of task.items) if (item.status === 'PROCESSING') {
            item.status = 'NEEDS_REVIEW';
            item.errorCode = 'INTERRUPTED';
            item.errorMessage = 'Ứng dụng đã dừng khi đang đăng. Hãy kiểm tra Facebook trước khi thử lại.';
            changed = true;
          }
          if (changed) task.status = deriveTaskStatus(task.items, { isPaused: task.status === 'PAUSED', isCancelled: task.status === 'CANCELLED' });
        }
        if (changed) {
          this.store.saveWorkspace(workspace);
          this.onEvent({ type: 'workspace-sync', tasks: workspace.tasks });
        }
      });
      this.dispatchAccountQueue();
      return;
    }
    if (this.activeAttempt || this.finalizingTasks.size) return;

    if (qState.waitingNextRound) {
      const cloned = await this.cloneTaskForNextRound(qState.sourceTaskId ?? '');
      if (!cloned || !cloned.items.length) {
        this.store.saveRunnerSettings({ queue: { ...EMPTY_QUEUE, groupsPerBatch: qState.groupsPerBatch ?? settings.groupsPerBatch } });
        this.emitRunnerStatus();
        return;
      }
      const nextQueue: DesktopQueueState = {
        ...qState,
        active: true,
        taskId: cloned.id,
        sourceTaskId: cloned.id,
        nextDueAt: null,
        waitingNextRound: false,
        lastLoopError: null,
        consecutiveFailures: 0,
      };
      this.store.saveRunnerSettings({ queue: nextQueue });
      this.emitRunnerStatus();
      this.dispatchSingleTaskBatch(cloned.id);
      return;
    }

    if (qState.taskId) {
      await this.store.runExclusive(async () => {
        const ws = this.store.loadWorkspace();
        const task = ws?.tasks.find((t) => t.id === qState.taskId);
        if (!ws || !task) return;
        let changed = false;
        for (const item of task.items) {
          if (item.status === 'PROCESSING') {
            item.status = 'NEEDS_REVIEW';
            item.errorCode = 'INTERRUPTED';
            item.errorMessage = 'Ứng dụng đã dừng khi đang đăng. Hãy kiểm tra Facebook trước khi thử lại.';
            changed = true;
          }
        }
        if (changed) {
          task.status = deriveTaskStatus(task.items, { isPaused: task.status === 'PAUSED', isCancelled: task.status === 'CANCELLED' });
          this.store.saveWorkspace(ws);
          this.onEvent({ type: 'workspace-sync', tasks: ws.tasks });
        }
      });
      this.dispatchSingleTaskBatch(qState.taskId);
      return;
    }

    this.store.saveRunnerSettings({ queue: { ...EMPTY_QUEUE, groupsPerBatch: qState.groupsPerBatch ?? settings.groupsPerBatch } });
    this.emitRunnerStatus();
  }

  private async cloneTaskForNextRound(sourceTaskId: string, antiSpamOverride?: boolean, roundKey?: string): Promise<PublishingTask | null> {
    return this.store.runExclusive(async () => {
      const ws = this.store.loadWorkspace();
      if (!ws) return null;
      if (roundKey) {
        const existing = ws.tasks.find(task => task.idempotencyKey === roundKey);
        if (existing) return existing;
      }
      const src = ws.tasks.find((t) => t.id === sourceTaskId && t.executionMode === 'MANUAL_GROUP');
      if (!src || ['PAUSED', 'CANCELLED'].includes(src.status)) return null;

      const liveGroupIds = new Set(ws.groups.map((g) => g.id));
      const eligibleItems = src.items.filter((i) => !i.groupId || liveGroupIds.has(i.groupId));
      if (!eligibleItems.length) return null;

      const settings = { ...this.store.getRunnerSettings(), ...(antiSpamOverride !== undefined ? { antiSpamEnabled: antiSpamOverride } : {}) };
      const postMap = new Map(ws.posts.map((p) => [p.id, p]));
      const orderedItems = settings.antiSpamEnabled ? shuffleArray(eligibleItems) : eligibleItems;
      const now = new Date().toISOString();
      const nextTaskId = randomUUID();

      const nextItems: PublishingTaskItem[] = orderedItems.map((item) => {
        const livePost = item.sourcePostId ? postMap.get(item.sourcePostId) : undefined;
        const content =
          settings.antiSpamEnabled && livePost && hasSpintax(livePost.content)
            ? resolveSpintax(livePost.content)
            : item.contentSnapshot;
        const mediaOrder =
          settings.antiSpamEnabled && item.mediaSnapshots.length > 1
            ? shuffleArray(item.mediaSnapshots).map((m, idx) => ({ ...m, sortOrder: idx }))
            : item.mediaSnapshots.map((m) => ({ ...m }));
        return {
          ...item,
          id: randomUUID(),
          taskId: nextTaskId,
          contentSnapshot: content,
          mediaSnapshots: mediaOrder,
          status: 'WAITING_CONFIRMATION',
          confirmationType: null,
          resultPostUrl: null,
          externalPostId: null,
          errorCode: null,
          errorMessage: null,
          attemptCount: 1,
          startedAt: now,
          finishedAt: null,
          createdAt: now,
          updatedAt: now,
        };
      });

      const clonedTask: PublishingTask = {
        ...src,
        id: nextTaskId,
        status: 'WAITING_CONFIRMATION',
        scheduledAt: null,
        idempotencyKey: roundKey ?? `desktop-loop-${sourceTaskId}-${Date.now()}`,
        startedAt: now,
        finishedAt: null,
        createdAt: now,
        updatedAt: now,
        items: nextItems,
      };
      ws.tasks = [clonedTask, ...ws.tasks];
      this.store.saveWorkspace(ws);
      this.onEvent({ type: 'workspace-sync', tasks: ws.tasks });
      return clonedTask;
    });
  }

  private async updateItemState(
    taskId: string,
    itemId: string,
    patch: Partial<PublishingTaskItem>,
    taskStatusOverride?: PublishingTask['status']
  ): Promise<PublishingTask | null> {
    return this.store.runExclusive(async () => {
      const ws = this.store.loadWorkspace();
      if (!ws) return null;
      const tIdx = ws.tasks.findIndex((t) => t.id === taskId);
      if (tIdx < 0) return null;
      const task = ws.tasks[tIdx];
      const iIdx = task.items.findIndex((i) => i.id === itemId);
      if (iIdx < 0) return null;

      const nextItems = [...task.items];
      nextItems[iIdx] = { ...nextItems[iIdx], ...patch, updatedAt: new Date().toISOString() };
      const derived =
        taskStatusOverride ??
        deriveTaskStatus(nextItems, {
          isPaused: task.status === 'PAUSED',
          isCancelled: task.status === 'CANCELLED',
        });
      const isDone = ['COMPLETED', 'FAILED', 'PARTIAL_FAILED', 'NEEDS_REVIEW', 'CANCELLED'].includes(derived);
      const updatedTask: PublishingTask = {
        ...task,
        status: derived,
        items: nextItems,
        startedAt: task.startedAt ?? new Date().toISOString(),
        finishedAt: isDone ? new Date().toISOString() : null,
        updatedAt: new Date().toISOString(),
      };
      ws.tasks = [...ws.tasks];
      ws.tasks[tIdx] = updatedTask;
      this.store.saveWorkspace(ws);
      this.onEvent({ type: 'workspace-sync', tasks: ws.tasks });
      return updatedTask;
    });
  }

  private async executeItem(
    taskId: string,
    itemId: string,
    attemptKey: string = taskId,
    startDelayMs = 0
  ): Promise<void> {
    const attempt: { itemId: string; taskId: string; cancelled: boolean; page?: Page; facebookUid?: string } = { itemId, taskId, cancelled: false };
    if (this.activeAttempts.has(attemptKey)) return;
    this.activeAttempts.set(attemptKey, attempt);
    let outcome: 'SUBMITTED' | 'NOT_SUBMITTED' | 'UNKNOWN' = 'NOT_SUBMITTED';
    let finalReason = 'CONNECTION_LOST';
    let finalDetail: string | undefined;
    let page: Page | null = null;
    let taskAccountId: string | null = null;
    let markedProcessing = false;
    let cancelledBeforeLaunch = false;

    try {
      if (startDelayMs > 0) {
        const untilMs = Date.now() + startDelayMs;
        while (!attempt.cancelled && !this.shuttingDown && Date.now() < untilMs) {
          await new Promise((resolve) => setTimeout(resolve, Math.min(50, Math.max(1, untilMs - Date.now()))));
        }
      }
      if (attempt.cancelled || this.shuttingDown) {
        cancelledBeforeLaunch = true;
        return;
      }

      const ws = this.store.loadWorkspace();
      const task = ws?.tasks.find((t) => t.id === taskId);
      const item = task?.items.find((i) => i.id === itemId);
      if (!task || !item || ['PAUSED', 'CANCELLED'].includes(task.status)) {
        cancelledBeforeLaunch = true;
        return;
      }
      taskAccountId = task.facebookAccountId ?? null;
      this.activeAccountId = taskAccountId;
      if (this.store.getRunnerSettings().queue.parallelTaskIds?.length) {
        const account = ws!.accounts.find(candidate => candidate.id === taskAccountId);
        const group = ws!.groups.find(candidate => candidate.id === item.groupId);
        if (!account || account.status === 'DISCONNECTED' || !group || group.facebookAccountId !== account.id) {
          throw Error('AUTH_REQUIRED:Hồ sơ hoặc nhóm đã thay đổi. Hãy kiểm tra lại lượt đăng song song.');
        }
      }

      markedProcessing = true;
      await this.updateItemState(
        taskId,
        itemId,
        {
          status: 'PROCESSING',
          startedAt: new Date().toISOString(),
          errorCode: null,
          errorMessage: null,
        },
        'RUNNING'
      );

      const groupUrl = normalizeFacebookGroupUrl(item.destinationUrlSnapshot);
      if (!groupUrl) throw Error('DOM_CHANGED:URL nhóm đích không hợp lệ.');

      const settings = this.store.getRunnerSettings();
      const accountSettings = settings.queue.accountOptions?.[taskId];
      const mediaInputs: SerializedMediaInput[] = [];
      for (const m of [...item.mediaSnapshots].sort((a, b) => a.sortOrder - b.sortOrder)) {
        const stored = this.store.readMediaBytes(m);
        if (!stored) throw Error(`MEDIA_FAILED:Không tìm thấy tệp "${m.originalName}" trên máy.`);
        mediaInputs.push({
          name: stored.originalName,
          mime: stored.mimeType,
          base64: Buffer.from(stored.bytes).toString('base64'),
        });
      }

      const ctx = await this.getOrLaunchContext(taskAccountId);
      if (this.store.getRunnerSettings().queue.parallelTaskIds?.length) {
        const uid = await this.readCookiesUid(ctx);
        const expectedUid = ws!.accounts.find(account => account.id === taskAccountId)?.facebookUid;
        if (!uid || (expectedUid && uid !== expectedUid)) throw Error('AUTH_REQUIRED:Phiên Facebook không khớp hồ sơ của tác vụ.');
        if ([...this.activeAttempts.values()].some(other => other.taskId !== taskId && other.facebookUid === uid)) throw Error('AUTH_REQUIRED:Hai hồ sơ đang đăng nhập cùng tài khoản Facebook.');
        attempt.facebookUid = uid;
      }
      page = await this.browserPages.createWorkPage(ctx);
      attempt.page = page;
      await page.goto(groupUrl, { waitUntil: 'domcontentloaded', timeout: 35000 });
      await page.waitForTimeout(1200);
      await this.persistAuthCookies(ctx, taskAccountId);
      if (attempt.cancelled) throw Error('CANCELLED');

      const expectedPath = new URL(groupUrl).pathname.replace(/\/$/, '');
      const text = [item.contentSnapshot, item.linkSnapshot].filter(Boolean).join('\n\n');
      const result = await page.evaluate(runFacebookGroupPostInPage, {
        expectedPath,
        text,
        antiSpam: accountSettings?.antiSpamEnabled ?? settings.antiSpamEnabled,
        media: mediaInputs,
      });

      if (!result?.submitted) throw Error('SUBMISSION_SENT:Chưa xác nhận được kết quả gửi bài.');
      outcome = 'SUBMITTED';
      finalReason = 'SUBMISSION_SENT';
      await this.updateItemState(taskId, itemId, {
        status: 'NEEDS_REVIEW',
        errorCode: 'BROWSER_RESULT_UNVERIFIED',
        errorMessage:
          'Đã bấm nút Đăng trên Facebook. Hãy mở nhóm kiểm tra bài viết (hoặc chờ quản trị viên duyệt) rồi xác nhận kết quả.',
        finishedAt: new Date().toISOString(),
      });

      if (result.settled && !result.keepTabOpen && page) {
        await page.waitForTimeout(1500);
        await page.close().catch(() => {});
        page = null;
      }
    } catch (error) {
      const parsed = parseErrorReason(error);
      finalReason = parsed.reason;
      finalDetail = parsed.detail;
      if (!markedProcessing && (attempt.cancelled || finalReason === 'CANCELLED')) {
        cancelledBeforeLaunch = true;
        return;
      }
      const mayHaveSubmitted = finalReason === 'SUBMISSION_SENT' || Boolean(await page?.evaluate(() => (window as any).__fbPostProSubmitted === true).catch(() => false));
      outcome = mayHaveSubmitted ? 'UNKNOWN' : 'NOT_SUBMITTED';
      const isEmergencySafety = finalReason === 'RESTRICTION' || finalReason === 'AUTH_REQUIRED';

      await this.updateItemState(
        taskId,
        itemId,
        {
          status: outcome === 'NOT_SUBMITTED' ? 'FAILED' : 'NEEDS_REVIEW',
          errorCode: isEmergencySafety ? finalReason : outcome === 'NOT_SUBMITTED' ? 'BROWSER_NOT_SUBMITTED' : 'BROWSER_RESULT_UNVERIFIED',
          errorMessage: finalDetail ?? finalReason,
          finishedAt: new Date().toISOString(),
        },
        isEmergencySafety ? 'PAUSED' : undefined
      );

      if (page && outcome === 'NOT_SUBMITTED' && !['RESTRICTION', 'AUTH_REQUIRED'].includes(finalReason)) {
        await page.close().catch(() => {});
        page = null;
      }
    } finally {
      this.activeAttempts.delete(attemptKey);
      this.finalizingTasks.add(attemptKey);
      try {
        if (!cancelledBeforeLaunch) {
          await this.handleAttemptFinished(taskId, outcome, finalReason, finalDetail);
        }
      } finally {
        this.finalizingTasks.delete(attemptKey);
        if (this.store.getRunnerSettings().queue.parallelTaskIds?.length) this.dispatchAccountQueue();
      }
    }
  }

  private async handleAttemptFinished(
    taskId: string,
    outcome: 'SUBMITTED' | 'NOT_SUBMITTED' | 'UNKNOWN',
    reason: string,
    detail?: string
  ): Promise<void> {
    const settings = this.store.getRunnerSettings();
    const qState = settings.queue;
    if (!qState.active || (qState.parallelTaskIds?.length ? !qState.parallelTaskIds.includes(taskId) : qState.taskId !== taskId)) return;

    if (reason === 'RESTRICTION' || reason === 'AUTH_REQUIRED') {
      this.cancelActiveAttempts();
      const lock: DesktopSafetyLock = {
        locked: true,
        reason,
        message: detail || 'Facebook cảnh báo hạn chế hoặc yêu cầu xác minh tài khoản.',
        lockedAt: new Date().toISOString(),
        facebookUid: this.store.loadWorkspace()?.accounts.find(account => account.id === this.store.loadWorkspace()?.tasks.find(task => task.id === taskId)?.facebookAccountId)?.facebookUid ?? null,
      };
      this.store.saveRunnerSettings({
        safetyLock: lock,
        queue: { ...EMPTY_QUEUE, parallelTaskIds: qState.parallelTaskIds, taskId, lastLoopError: lock.message },
      });
      this.emitRunnerStatus();
      return;
    }

    const batchSize = qState.parallelTaskIds?.length ? 1 : clampGroupsPerBatch(qState.groupsPerBatch ?? settings.groupsPerBatch, 1);
    const nextFailures = outcome === 'SUBMITTED' ? 0 : qState.consecutiveFailures + 1;
    const baseThreshold = reason === 'COMPOSER_UNAVAILABLE' ? 6 : 3;
    const threshold = batchSize > 1 ? Math.max(baseThreshold, batchSize) : baseThreshold;
    if (nextFailures >= threshold) {
      this.cancelActiveAttempts();
      const lock: DesktopSafetyLock = {
        locked: true,
        reason: 'CONSECUTIVE_FAILURES',
        message: `Có ${nextFailures} lượt đăng liên tiếp không gửi được lên Facebook. Đã tự động dừng tiến trình để bảo vệ tài khoản.`,
        lockedAt: new Date().toISOString(),
        facebookUid: this.lastProfileSnapshot?.facebookUid ?? null,
      };
      this.store.saveRunnerSettings({
        safetyLock: lock,
        queue: { ...EMPTY_QUEUE, groupsPerBatch: batchSize, parallelTaskIds: qState.parallelTaskIds, taskId, lastLoopError: lock.message },
      });
      this.emitRunnerStatus();
      return;
    }

    const ws = this.store.loadWorkspace();
    if (qState.parallelTaskIds?.length) {
      const dueAt = Date.now() + computeDelayMs(settings.postDelayMinutes, false);
      this.store.saveRunnerSettings({ queue: { ...qState, accountNextDueAt: { ...qState.accountNextDueAt, [taskId]: dueAt }, consecutiveFailures: nextFailures } });
      this.dispatchAccountQueue();
      return;
    }

    // If other tabs from the same cluster are still posting, let them finish before resting.
    if (this.hasActiveAttemptsForTask(taskId)) {
      this.store.saveRunnerSettings({
        queue: { ...qState, consecutiveFailures: nextFailures },
      });
      this.emitRunnerStatus();
      return;
    }

    const task = ws?.tasks.find((t) => t.id === taskId && !['PAUSED', 'CANCELLED'].includes(t.status));
    const nextItem = task?.items.find((i) => ['PENDING', 'WAITING_CONFIRMATION'].includes(i.status));
    if (task && nextItem) {
      const nextDueAt = Date.now() + computeDelayMs(settings.postDelayMinutes, settings.antiSpamEnabled, 0.85, 0.45);
      this.store.saveRunnerSettings({
        queue: {
          ...qState,
          active: true,
          taskId: task.id,
          sourceTaskId: task.id,
          groupsPerBatch: batchSize,
          nextDueAt,
          waitingNextRound: false,
          consecutiveFailures: nextFailures,
        },
      });
      this.scheduleNextTick(nextDueAt);
      this.emitRunnerStatus();
      return;
    }

    if (!qState.loopEnabled || !task || ['PAUSED', 'CANCELLED'].includes(task.status)) {
      this.store.saveRunnerSettings({ queue: { ...EMPTY_QUEUE, groupsPerBatch: batchSize } });
      this.emitRunnerStatus();
      return;
    }

    const anySubmitted = task.items.some((i) => ['NEEDS_REVIEW', 'SUCCESS'].includes(i.status));
    if (!anySubmitted) {
      this.store.saveRunnerSettings({
        queue: { ...EMPTY_QUEUE, groupsPerBatch: batchSize, lastLoopError: 'Tất cả mục trong vòng vừa rồi đều lỗi nên đã tự dừng chế độ lặp.' },
      });
      this.emitRunnerStatus();
      return;
    }

    const waitMinutes = Math.max(1, Math.min(1440, qState.loopDelayMinutes || 10));
    const nextDueAt = Date.now() + computeDelayMs(waitMinutes, settings.antiSpamEnabled, 0.9, 0.25);
    this.store.saveRunnerSettings({
      queue: {
        ...qState,
        active: true,
        taskId: null,
        sourceTaskId: task.id,
        nextDueAt,
        loopRound: qState.loopRound + 1,
        waitingNextRound: true,
        lastLoopError: null,
        consecutiveFailures: nextFailures,
      },
    });
    this.scheduleNextTick(nextDueAt);
    this.emitRunnerStatus();
  }

  private async tickScheduledTasks(): Promise<void> {
    const dueIds: string[] = [];
    await this.store.runExclusive(async () => {
      const ws = this.store.loadWorkspace();
      if (!ws) return;
      const nowMs = Date.now();
      let changed = false;
      ws.tasks = ws.tasks.map((task) => {
        if (task.status === 'SCHEDULED' && task.scheduledAt && new Date(task.scheduledAt).getTime() <= nowMs) {
          changed = true;
          dueIds.push(task.id);
          const nextItems = task.items.map((item) => ({
            ...item,
            status: (task.executionMode === 'MANUAL_GROUP' ? 'WAITING_CONFIRMATION' : 'PENDING') as PublishingTaskItem['status'],
            updatedAt: new Date().toISOString(),
          }));
          return {
            ...task,
            status: (task.executionMode === 'MANUAL_GROUP' ? 'WAITING_CONFIRMATION' : 'QUEUED') as PublishingTask['status'],
            items: nextItems,
            updatedAt: new Date().toISOString(),
          };
        }
        return task;
      });
      if (changed) {
        this.store.saveWorkspace(ws);
        this.onEvent({ type: 'workspace-sync', tasks: ws.tasks });
      }
    });

    if (dueIds.length > 0 && !this.activeAttempt && !this.store.getRunnerSettings().queue.active) {
      await this.startQueue(dueIds[0]).catch(() => {});
    }
  }

  async shutdown(): Promise<void> {
    this.shuttingDown = true;
    await this.browsing.stopAll();
    this.cancelActiveAttempts();
    if (this.startupTimer) clearTimeout(this.startupTimer);
    this.clearQueueTimer();
    if (this.scheduleTimer) {
      clearInterval(this.scheduleTimer);
      this.scheduleTimer = null;
    }
    for (const [key, ctx] of this.contexts.entries()) {
      await this.persistAuthCookies(ctx, key === '__default__' ? null : key);
      await ctx.close().catch(() => {});
    }
    this.contexts.clear();
  }
}
