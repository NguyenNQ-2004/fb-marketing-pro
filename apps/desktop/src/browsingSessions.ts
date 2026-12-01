import { setTimeout as delay } from 'node:timers/promises';

export interface BrowsingOptions {
  minutes: number;
  mode: 'feed' | 'videos';
  allowLikes: boolean;
}

export interface BrowsingStatus {
  accountId: string;
  options: BrowsingOptions;
  status: 'starting' | 'running' | 'stopping' | 'stopped' | 'completed' | 'error';
  endsAt: number;
  likes: number;
  steps: number;
  message: string;
}

interface BrowsingDriver {
  step: (like: boolean) => Promise<{ liked: boolean; watching: boolean }>;
  close: () => Promise<void>;
}

interface BrowsingDependencies {
  canStart: (accountId: string) => void;
  open: (accountId: string, mode: BrowsingOptions['mode'], signal: AbortSignal) => Promise<BrowsingDriver>;
  now?: () => number;
  wait?: (ms: number, signal: AbortSignal) => Promise<void>;
}

export class BrowsingSessions {
  private sessions = new Map<string, { state: BrowsingStatus; abort: AbortController; done: Promise<void> }>();

  private readonly deps: BrowsingDependencies;

  constructor(deps: BrowsingDependencies) { this.deps = deps; }

  getStatuses(): BrowsingStatus[] {
    return [...this.sessions.values()].map(session => ({ ...session.state, options: { ...session.state.options } }));
  }

  start(accountId: string, options: BrowsingOptions): BrowsingStatus {
    if (!options || !Number.isInteger(options.minutes) || options.minutes < 1 || options.minutes > 60 ||
      !['feed', 'videos'].includes(options.mode) || typeof options.allowLikes !== 'boolean') {
      throw new Error('Chọn thời lượng từ 1 đến 60 phút và chế độ hợp lệ.');
    }
    if (this.isActive(accountId)) throw new Error('Hồ sơ này đang lướt. Hãy dừng lượt hiện tại trước.');
    this.deps.canStart(accountId);
    const now = this.deps.now ?? Date.now;
    const session = {
      state: { accountId, options: { ...options }, status: 'starting', endsAt: now() + options.minutes * 60000, likes: 0, steps: 0, message: 'Đang mở Facebook…' } as BrowsingStatus,
      abort: new AbortController(),
      done: Promise.resolve(),
    };
    this.sessions.set(accountId, session);
    session.done = (async () => {
      let driver: BrowsingDriver | undefined;
      try {
        driver = await this.deps.open(accountId, options.mode, session.abort.signal);
        let nextLikeAt = now() + 60000;
        while (!session.abort.signal.aborted && now() < session.state.endsAt) {
          session.state.status = 'running';
          const result = await driver.step(options.allowLikes && session.state.likes < 3 && now() >= nextLikeAt);
          if (session.abort.signal.aborted) break;
          if (result.liked) { session.state.likes++; nextLikeAt = now() + 60000; }
          session.state.steps++;
          session.state.message = result.watching ? 'Đang xem video' : 'Đang lướt bảng tin';
          const ms = Math.min(result.watching ? 25000 : 12000, session.state.endsAt - now());
          if (ms > 0) {
            await (this.deps.wait ?? ((waitMs, signal) => delay(waitMs, undefined, { signal })))(ms, session.abort.signal);
          }
        }
        session.state.status = session.abort.signal.aborted ? 'stopped' : 'completed';
        session.state.message = session.abort.signal.aborted ? 'Đã dừng' : 'Đã hết thời lượng';
      } catch (error) {
        session.state.status = session.abort.signal.aborted ? 'stopped' : 'error';
        session.state.message = session.abort.signal.aborted ? 'Đã dừng' : error instanceof Error ? error.message : 'Không tiếp tục lướt được.';
      } finally {
        await driver?.close().catch(() => {});
      }
    })();
    return { ...session.state, options: { ...session.state.options } };
  }

  isActive(accountId: string): boolean {
    const status = this.sessions.get(accountId)?.state.status;
    return status === 'starting' || status === 'running' || status === 'stopping';
  }

  async stop(accountId: string): Promise<void> {
    const session = this.sessions.get(accountId);
    if (!session || !this.isActive(accountId)) return;
    session.state.status = 'stopping';
    session.state.message = 'Đang dừng…';
    session.abort.abort();
    await session.done;
  }

  async stopAll(): Promise<void> {
    await Promise.all([...this.sessions.keys()].map(id => this.stop(id)));
  }
}
