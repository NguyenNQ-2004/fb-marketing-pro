import { AuthService, AccountService, PostService, ExtensionService } from './domainServices';
import { apiClient, HttpError } from './apiClient';
import type { DemoDatabase } from '../data/mockData';
import {
  computeDeviceConnectionStatus,
  type MediaAttachment,
  type PublishingTask,
  type ServiceResult,
} from '@fb-marketing-pro/shared';

const empty = (): DemoDatabase => ({
  users: [],
  plans: [],
  subscriptions: [],
  accounts: [],
  pages: [],
  groups: [],
  collections: [],
  collectionItems: [],
  posts: [],
  tasks: [],
  devices: [],
  orders: [],
  auditLogs: [],
});

const DRAFT_DEBOUNCE_MS = 800;

export class ApiAppService {
  private revision = 0;
  private loadId = 0;
  private listeners = new Set<() => void>();
  private state = {
    freeAccess: false,
    workspaceLoaded: false,
    db: empty(),
    currentUserId: null as string | null,
    schemaMigrationNotice: null as string | null,
    loading: true,
    error: null as string | null,
    adminStats: null as any,
    pending: 0,
  };
  private drafts = new Map<number, any>();
  private draftTimers = new Map<number, ReturnType<typeof setTimeout>>();
  private saving = false;
  private mutation: Promise<unknown> = Promise.resolve();
  private lastReloadAt = 0;
  private lastTaskSyncAt = 0;

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getStoreSnapshot = () => this.state;

  private publish(patch: Partial<typeof this.state>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((fn) => fn());
  }

  private mergeTask(task: PublishingTask) {
    const nextTasks = [task, ...this.state.db.tasks.filter((t) => t.id !== task.id)].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
    this.publish({ db: { ...this.state.db, tasks: nextTasks } });
  }

  async reloadTasks(): Promise<void> {
    if (!this.state.currentUserId) return;
    const revAtStart = this.revision;
    const tasks = (await apiClient.request<PublishingTask[]>('/tasks?limit=50')) ?? [];
    if (revAtStart !== this.revision || !this.state.currentUserId) return;
    this.lastTaskSyncAt = Date.now();
    const byId = new Map<string, PublishingTask>();
    for (const existing of this.state.db.tasks) {
      byId.set(existing.id, existing);
    }
    for (const fresh of tasks) {
      byId.set(fresh.id, fresh);
    }
    const merged = [...byId.values()].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
    this.publish({ db: { ...this.state.db, tasks: merged }, error: null });
  }

  async initialize() {
    window.addEventListener('beforeunload', (event) => {
      if (this.drafts.size > 0) {
        void this.flushDrafts().catch(() => {});
        event.preventDefault();
        event.returnValue = '';
      }
    });

    try {
      const user = await apiClient.restore();
      this.publish({
        workspaceLoaded: false,
        db: { ...empty(), users: [user] },
        currentUserId: user.id,
        error: null,
      });
      void this.reload().catch(() =>
        this.publish({ error: 'Đã đăng nhập nhưng chưa tải được dữ liệu. Hãy bấm Thử lại.' })
      );
    } catch (error) {
      if (error instanceof HttpError && error.status === 401) {
        this.publish({ workspaceLoaded: false, db: empty(), currentUserId: null, error: null });
      } else {
        this.publish({ error: 'Kết nối API quá chậm hoặc bị gián đoạn. Hãy bấm Thử lại.' });
      }
    } finally {
      this.publish({ loading: false });
    }

    let failures = 0;
    let polling = false;
    const runSafely = (tasksOnly: boolean) => {
      if (!this.state.currentUserId || this.saving || this.state.pending || polling) return;
      polling = true;
      const promise = tasksOnly ? this.reloadTasks() : this.reload();
      void promise
        .then(() => {
          failures = 0;
        })
        .catch(() => {
          if (++failures >= 2) {
            this.publish({
              error: 'Kết nối API bị gián đoạn; nội dung đang sửa vẫn được giữ trong trình duyệt.',
            });
          }
        })
        .finally(() => {
          polling = false;
        });
    };

    const maybePoll = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      const hasActive = this.state.db.tasks.some((t) =>
        ['RUNNING', 'QUEUED', 'WAITING_CONFIRMATION'].includes(t.status)
      );
      const hasScheduled = this.state.db.tasks.some((t) => t.status === 'SCHEDULED');
      if (hasActive) {
        if (Date.now() - this.lastTaskSyncAt >= 25000) runSafely(true);
        return;
      }
      const fullGap = hasScheduled ? 180000 : 360000;
      if (Date.now() - this.lastReloadAt >= fullGap) {
        runSafely(false);
      }
    };

    window.setInterval(maybePoll, 10000);

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
          if (this.drafts.size > 0) void this.flushDrafts().catch(() => {});
          return;
        }
        if (this.state.currentUserId && Date.now() - Math.max(this.lastReloadAt, this.lastTaskSyncAt) >= 45000) {
          const hasActive = this.state.db.tasks.some((t) =>
            ['RUNNING', 'QUEUED', 'WAITING_CONFIRMATION'].includes(t.status)
          );
          runSafely(hasActive);
        }
      });
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('message', (event: MessageEvent) => {
        if (
          event.origin === window.location.origin &&
          event.data?.type === 'FB_POST_PRO_SYNC_UPDATED' &&
          this.state.currentUserId &&
          !document.hidden
        ) {
          const scope = event.data?.scope as string | undefined;
          if (scope === 'tasks') {
            if (Date.now() - this.lastTaskSyncAt >= 2500) runSafely(true);
          } else if (Date.now() - this.lastReloadAt >= 4000) {
            runSafely(false);
          }
        }
      });
    }
  }

  async reload() {
    const revision = this.revision;
    const id = ++this.loadId;
    let result: any;
    try {
      result = await apiClient.request('/workspace');
    } catch (error) {
      if (
        id === this.loadId &&
        this.state.currentUserId &&
        error instanceof HttpError &&
        error.status === 401
      ) {
        this.publish({
          freeAccess: false,
          workspaceLoaded: false,
          db: empty(),
          currentUserId: null,
          error: 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.',
        });
      }
      throw error;
    }
    if (revision !== this.revision || id !== this.loadId) return;
    this.lastReloadAt = Date.now();
    this.lastTaskSyncAt = this.lastReloadAt;

    const db: DemoDatabase = { ...empty(), ...result };
    if (result.admin) {
      db.users = [
        ...db.users,
        ...result.admin.users.filter((u: any) => !db.users.some((x) => x.id === u.id)),
      ];
      db.subscriptions = result.admin.subscriptions;
      db.orders = result.admin.orders;
    }
    for (const [slot, patch] of this.drafts) {
      if (patch.userId !== result.users[0].id) continue;
      db.posts = db.posts.map((p) =>
        p.userId === result.users[0].id && p.slotNumber === slot ? { ...p, ...patch } : p
      );
    }
    this.publish({
      freeAccess: result.freeAccess === true,
      workspaceLoaded: true,
      db,
      currentUserId: result.users[0].id,
      error: null,
      adminStats: result.admin?.summary ?? null,
    });
  }

  private async perform(path: string, method = 'POST', body?: any): Promise<ServiceResult<any>> {
    this.publish({ pending: this.state.pending + 1 });
    try {
      const data = await apiClient.request(path, method, body);
      if (path === '/auth/login') {
        for (const [slot, patch] of this.drafts) {
          if (patch.userId !== data.user.id) {
            const t = this.draftTimers.get(slot);
            if (t) clearTimeout(t);
            this.draftTimers.delete(slot);
            this.drafts.delete(slot);
          }
        }
      }
      this.revision++;

      if (path === '/auth/login' && data?.user) {
        this.publish({
          workspaceLoaded: false,
          db: { ...empty(), users: [data.user] },
          currentUserId: data.user.id,
          error: null,
        });
        void this.reload().catch(() =>
          this.publish({ error: 'Đã đăng nhập nhưng chưa tải được dữ liệu. Hãy bấm Thử lại.' })
        );
      } else if (
        data?.id &&
        (path === '/tasks' ||
          /^\/tasks\/[^/]+\/(pause|resume|cancel|schedule)$/.test(path) ||
          /^\/task-items\/[^/]+\/(confirm|retry)$/.test(path))
      ) {
        this.mergeTask(data as PublishingTask);
      } else if (path === '/tasks/bulk-delete' && Array.isArray(data?.deletedIds)) {
        const deleted = new Set<string>(data.deletedIds);
        this.publish({
          db: { ...this.state.db, tasks: this.state.db.tasks.filter((t) => !deleted.has(t.id)) },
        });
      } else if (/^\/tasks\/[^/]+$/.test(path) && method === 'DELETE') {
        const deletedId = path.split('/')[2];
        this.publish({
          db: { ...this.state.db, tasks: this.state.db.tasks.filter((t) => t.id !== deletedId) },
        });
      } else if (/^\/accounts\/[^/]+$/.test(path) && method === 'DELETE') {
        const deletedId = path.split('/')[2];
        const removedGroupIds = new Set(
          this.state.db.groups.filter((g) => g.facebookAccountId === deletedId).map((g) => g.id)
        );
        this.publish({
          db: {
            ...this.state.db,
            accounts: this.state.db.accounts.filter((a) => a.id !== deletedId),
            pages: this.state.db.pages.filter((p) => p.facebookAccountId !== deletedId),
            groups: this.state.db.groups.filter((g) => g.facebookAccountId !== deletedId),
            collectionItems: this.state.db.collectionItems.filter(
              (ci) => !removedGroupIds.has(ci.groupId)
            ),
            tasks: this.state.db.tasks.map((t) =>
              t.facebookAccountId === deletedId ? { ...t, facebookAccountId: null } : t
            ),
          },
        });
      } else if (path === '/groups' && method === 'POST' && data?.id) {
        const nextGroups = [data, ...this.state.db.groups.filter((g) => g.id !== data.id)];
        this.publish({ db: { ...this.state.db, groups: nextGroups } });
      } else if (/^\/groups\/[^/]+$/.test(path) && method === 'PATCH' && data?.id) {
        const nextGroups = this.state.db.groups.map((g) => (g.id === data.id ? data : g));
        this.publish({ db: { ...this.state.db, groups: nextGroups } });
      } else if (/^\/groups\/[^/]+$/.test(path) && method === 'DELETE') {
        const deletedId = path.split('/')[2];
        this.publish({
          db: {
            ...this.state.db,
            groups: this.state.db.groups.filter((g) => g.id !== deletedId),
            collectionItems: this.state.db.collectionItems.filter((ci) => ci.groupId !== deletedId),
          },
        });
      } else if (path === '/posts/save' && data?.id) {
        const nextPosts = [data, ...this.state.db.posts.filter((p) => p.id !== data.id)];
        this.publish({ db: { ...this.state.db, posts: nextPosts } });
      } else if (/^\/posts\/saved\/[^/]+$/.test(path) && method === 'DELETE') {
        const deletedId = path.split('/')[3];
        this.publish({
          db: {
            ...this.state.db,
            posts: this.state.db.posts.filter((p) => p.id !== deletedId),
          },
        });
      } else {
        try {
          await this.reload();
        } catch {
          this.publish({ error: 'Thao tác đã lưu nhưng chưa tải lại được dữ liệu. Hãy thử tải lại trang.' });
        }
      }
      return { ok: true, data };
    } catch (error) {
      return {
        ok: false,
        code: error instanceof HttpError ? error.code : 'NETWORK_ERROR',
        error: error instanceof Error ? error.message : 'Network error',
      };
    } finally {
      this.publish({ pending: Math.max(0, this.state.pending - 1) });
    }
  }

  login = async (req: any) => {
    const result = await this.perform('/auth/login', 'POST', req);
    return result.ok ? { ...result, data: { user: result.data.user, isDemoSession: false } } : result;
  };

  register = async (req: any) => {
    const created = await AuthService.register(req).catch((error) => ({ error }));
    if (created.error) return { ok: false, error: created.error.message };
    return this.login({ email: req.email, password: req.password });
  };

  loginAsDemoUser = async (_id: string) => ({ ok: false, error: 'Demo login is unavailable in API mode.' });

  forgotPassword = async (req: any) => {
    try {
      const data = await AuthService.forgot(req);
      return { ok: true, data: { ...data, resetTokenPreview: '' } };
    } catch (e) {
      return { ok: false, error: String((e as Error).message) };
    }
  };

  resetPassword = async (req: any) => {
    try {
      return { ok: true, data: await AuthService.reset(req) };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  };

  changePassword = (_user: string, req: any) => this.perform('/auth/change-password', 'POST', req);

  logout = async () => {
    this.revision++;
    this.loadId++;
    for (const t of this.draftTimers.values()) clearTimeout(t);
    this.draftTimers.clear();
    try {
      await apiClient.request('/auth/logout', 'POST');
    } finally {
      this.drafts.clear();
      this.publish({
        freeAccess: false,
        workspaceLoaded: false,
        db: empty(),
        currentUserId: null,
        error: null,
      });
    }
  };

  dismissSchemaMigrationNotice = () => {};
  resetDemoDatabase = () => {
    throw Error('DEMO reset is disabled in API mode');
  };

  isMediaReferenced = (id: string) =>
    this.state.db.posts.some((p) => p.media.some((m) => m.id === id)) ||
    this.state.db.tasks.some((t) => t.items.some((i) => i.mediaSnapshots.some((m) => m.id === id)));

  private commitDraftSlot = (slot: number): Promise<ServiceResult<any>> => {
    const run = async (): Promise<ServiceResult<any>> => {
      const current = this.drafts.get(slot);
      if (!current) return { ok: true };
      this.saving = true;
      try {
        const sent = await PostService.saveDraft(slot, {
          content: current.content,
          linkUrl: current.linkUrl,
          media: current.media.map((m: MediaAttachment) => ({ id: m.id })),
        });
        this.revision++;
        if (this.drafts.get(slot) === current) {
          this.drafts.delete(slot);
        }
        this.publish({ error: null });
        return { ok: true, data: sent };
      } catch (e) {
        this.publish({
          error: 'Nội dung nháp chưa đồng bộ lên máy chủ (vẫn giữ an toàn trên trình duyệt).',
        });
        return { ok: false, error: (e as Error).message };
      } finally {
        this.saving = false;
      }
    };
    const result = this.mutation.then(run, run);
    this.mutation = result;
    return result;
  };

  updateDraftSlot = async (_user: string, slot: number, patch: any): Promise<ServiceResult<any>> => {
    const previous = this.state.db.posts.find(
      (p) => p.slotNumber === slot && p.userId === this.state.currentUserId
    );
    if (!previous) return { ok: false, error: 'Draft not loaded.' };

    const pending = { ...previous, ...this.drafts.get(slot), ...patch };
    this.revision++;
    this.drafts.set(slot, pending);
    this.publish({
      db: {
        ...this.state.db,
        posts: this.state.db.posts.map((p) => (p.id === previous.id ? pending : p)),
      },
    });

    const existingTimer = this.draftTimers.get(slot);
    if (existingTimer) {
      clearTimeout(existingTimer);
      this.draftTimers.delete(slot);
    }

    const immediate = patch.media !== undefined || (patch.content === '' && patch.linkUrl === null);
    if (immediate) {
      return this.commitDraftSlot(slot);
    }

    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.draftTimers.delete(slot);
        void this.commitDraftSlot(slot).then(resolve);
      }, DRAFT_DEBOUNCE_MS);
      this.draftTimers.set(slot, timer);
    });
  };

  flushDrafts = async () => {
    for (const [slot, timer] of [...this.draftTimers]) {
      clearTimeout(timer);
      this.draftTimers.delete(slot);
      if (this.drafts.has(slot)) {
        const res = await this.commitDraftSlot(slot);
        if (!res.ok) throw Error(res.error);
      }
    }
    for (const [slot] of [...this.drafts]) {
      const res = await this.commitDraftSlot(slot);
      if (!res.ok) throw Error(res.error);
    }
  };

  resetDraftSlot = (u: string, slot: number) =>
    this.updateDraftSlot(u, slot, { content: '', linkUrl: null, media: [] });

  savePostTemplate = (_u: string, req: any) =>
    this.perform('/posts/save', 'POST', { ...req, media: req.media.map((m: any) => ({ id: m.id })) });
  deleteSavedPost = (_u: string, id: string) => this.perform(`/posts/saved/${id}`, 'DELETE');

  createGroup = (_u: string, req: any) => this.perform('/groups', 'POST', req);
  updateGroup = (_u: string, id: string, req: any) => this.perform(`/groups/${id}`, 'PATCH', req);
  deleteGroup = (_u: string, id: string) => this.perform(`/groups/${id}`, 'DELETE');
  importGroups = (_u: string, rows: any) => this.perform('/groups/import', 'POST', { rows });

  createCollection = (_u: string, name: string, groupIds: string[]) =>
    this.perform('/collections', 'POST', { name, groupIds });
  renameCollection = (_u: string, id: string, name: string) =>
    this.perform(`/collections/${id}`, 'PATCH', { name });
  setCollectionGroups = (_u: string, id: string, groupIds: string[]) =>
    this.perform(`/collections/${id}`, 'PATCH', { groupIds });
  deleteCollection = (_u: string, id: string) => this.perform(`/collections/${id}`, 'DELETE');

  createTask = async (_u: string, req: any) => {
    try {
      await this.flushDrafts();
      return this.perform('/tasks', 'POST', req);
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  };
  rescheduleTask = (_u: string, req: any) =>
    this.perform(`/tasks/${req.taskId}/schedule`, 'PATCH', { scheduledAt: req.scheduledAt });
  triggerDueScheduledTaskDemo = async (_u: string, _id: string) => ({
    ok: false,
    error: 'Only the server scheduler may start real scheduled tasks.',
  });
  pauseTask = (_u: string, id: string) => this.perform(`/tasks/${id}/pause`);
  resumeTask = (_u: string, id: string) => this.perform(`/tasks/${id}/resume`);
  cancelTask = (_u: string, id: string) => this.perform(`/tasks/${id}/cancel`);

  confirmTaskItem = (_u: string, req: any) => {
    const { taskId: _taskId, itemId, ...body } = req;
    return this.perform(`/task-items/${itemId}/confirm`, 'POST', body);
  };
  retryTaskItem = (_u: string, _t: string, id: string) => this.perform(`/task-items/${id}/retry`);
  retryFailedItems = async (u: string, id: string) => {
    const task = this.state.db.tasks.find((t) => t.id === id);
    let result: any = { ok: false, error: 'No retryable failed items.' };
    for (const i of task?.items.filter((i) => i.status === 'FAILED') ?? []) {
      result = await this.retryTaskItem(u, id, i.id);
      if (!result.ok) return result;
    }
    return result;
  };
  deleteTasks = (_u: string, ids: string[]) =>
    ids.length === 1
      ? this.perform(`/tasks/${ids[0]}`, 'DELETE')
      : this.perform('/tasks/bulk-delete', 'POST', { ids });

  createManualProfile = (_u: string, req: any) => this.perform('/accounts/connect', 'POST', req);
  simulateDemoOAuthConnect = async (_u: string, _name: string) => {
    try {
      const r = await AccountService.oauth();
      window.location.assign(r.url);
      return { ok: false, error: 'Continue authorization on Meta.' };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  };
  refreshAccountStatus = (_u: string, id: string) => this.perform(`/accounts/${id}/refresh`);
  disconnectAccount = (_u: string, id: string) => this.perform(`/accounts/${id}/disconnect`);
  deleteAccount = (_u: string, id: string) => this.perform(`/accounts/${id}`, 'DELETE');
  syncPages = (_u: string, id: string) => this.perform(`/accounts/${id}/sync-pages`);

  connectExtensionDevice = async (_u: string, _name: string) => {
    try {
      const result = await ExtensionService.pairing();
      return { ok: true, data: { pairingCode: result.code, expiresIn: result.expiresIn } };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  };
  checkDeviceConnection = async (_u: string, id: string) => {
    try {
      await this.reload();
      const device = this.state.db.devices.find((d) => d.id === id);
      if (
        !device ||
        device.revokedAt ||
        (device.tokenExpiresAt && new Date(device.tokenExpiresAt) <= new Date()) ||
        computeDeviceConnectionStatus(device) !== 'CONNECTED'
      ) {
        return { ok: false, error: 'Thiết bị đang ngoại tuyến, đã hết hạn hoặc đã bị thu hồi.' };
      }
      return { ok: true, data: device };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  };
  revokeDevice = (_u: string, id: string) => this.perform(`/extension/devices/${id}`, 'DELETE');

  createPaymentOrder = (_u: string, req: any) => this.perform('/payments/orders', 'POST', req);
  checkOrderStatus = (_u: string, id: string) => this.perform(`/payments/orders/${id}`, 'GET');
  cancelPaymentOrder = (_u: string, id: string) =>
    this.perform(`/payments/orders/${id}/cancel`);

  grantSubscription = (req: any) => this.perform('/admin/subscriptions', 'POST', req);
  updateUser = (_u: string, req: any) => {
    const { userId, ...body } = req;
    return this.perform(`/admin/users/${userId}`, 'PATCH', body);
  };
  upsertPlan = (_u: string, req: any) => {
    const { id, ...body } = req;
    return this.perform(id ? `/admin/plans/${id}` : '/admin/plans', id ? 'PATCH' : 'POST', body);
  };
  confirmPaymentOrderDemo = (_u: string, req: any) =>
    this.perform(`/admin/payments/${req.orderId}/confirm`, 'POST', {
      providerReference: req.providerReference,
      evidence: req.evidence,
    });
}

export const apiAppService = new ApiAppService();
