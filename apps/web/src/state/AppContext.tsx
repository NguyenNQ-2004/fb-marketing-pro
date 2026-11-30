import React, {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react';
import { appService as mockAppService } from '../services/appService';
import { apiAppService } from '../services/apiService';
import { IS_DEMO_MODE, IS_DESKTOP_APP } from '../config/demoConfig';
import { FREE_ACCESS_LIMITS } from '@fb-marketing-pro/shared';
import type {
  AdminConfirmPaymentRequest,
  AdminUpdateUserRequest,
  ChangePasswordRequest,
  ConfirmTaskItemRequest,
  CreateManualProfileRequest,
  CreatePaymentOrderRequest,
  CreatePublishingTaskRequest,
  ForgotPasswordRequest,
  LoginRequest,
  RegisterRequest,
  RescheduleTaskRequest,
  ResetPasswordRequest,
  SavePostTemplateRequest,
  ServiceResult,
  UpsertGroupRequest,
  UpsertPlanRequest,
} from '../types/api';
import type {
  AuditLog,
  ExtensionDevice,
  FacebookAccount,
  FacebookGroup,
  FacebookPage,
  GroupCollection,
  GroupCollectionItem,
  MediaAttachment,
  PaymentOrder,
  Plan,
  Post,
  PublishingTask,
  Subscription,
  User,
} from '../types/domain';
import type {
  DeviceViewModel,
  SubscriptionUsageSummary,
  ToastMessage,
  ToastType,
} from '../types/viewModels';
import {
  computeDeviceConnectionStatus,
  computeSubscriptionUsage,
  generateId,
} from '../utils/formatters';

interface AppContextValue {
  freeAccess: boolean;
  workspaceLoaded: boolean;
  connectionLoading: boolean;
  connectionError: string | null;
  networkPending: boolean;
  adminStats: any;
  retryConnection: () => Promise<void>;
  // Session & schema migration status
  currentUser: User | null;
  schemaMigrationNotice: string | null;
  dismissSchemaMigrationNotice: () => void;
  // User-scoped workspace data
  accounts: FacebookAccount[];
  pages: FacebookPage[];
  groups: FacebookGroup[];
  collections: GroupCollection[];
  collectionItems: GroupCollectionItem[];
  draftPosts: Post[];
  savedPosts: Post[];
  tasks: PublishingTask[];
  devices: DeviceViewModel[];
  orders: PaymentOrder[];
  plans: Plan[];
  activePlans: Plan[];
  subscription: Subscription | null;
  currentPlan: Plan | null;
  usageSummary: SubscriptionUsageSummary;
  // Admin-scoped full dataset (only populated when currentUser.role === 'ADMIN')
  allUsers: User[];
  allSubscriptions: Subscription[];
  allOrders: PaymentOrder[];
  allTasks: PublishingTask[];
  allAccounts: FacebookAccount[];
  allGroups: FacebookGroup[];
  allAuditLogs: AuditLog[];
  // Media helper
  isMediaReferenced: (mediaId: string) => boolean;
  // Toasts
  toasts: ToastMessage[];
  addToast: (type: ToastType, title: string, description?: string) => void;
  dismissToast: (id: string) => void;
  // Auth actions
  login: (req: LoginRequest) => Promise<ServiceResult<User>>;
  loginAsDemoUser: (userId: string) => Promise<ServiceResult<User>>;
  register: (req: RegisterRequest) => Promise<ServiceResult<User>>;
  forgotPassword: (req: ForgotPasswordRequest) => Promise<ServiceResult<{ resetTokenPreview: string }>>;
  resetPassword: (req: ResetPasswordRequest) => Promise<ServiceResult<{ message: string }>>;
  changePassword: (req: ChangePasswordRequest) => Promise<ServiceResult<{ message: string }>>;
  logout: () => Promise<void>;
  resetDemoData: () => void;
  // Post actions
  updateDraftSlot: (
    slotNumber: number,
    patch: { content?: string; linkUrl?: string | null; media?: MediaAttachment[]; facebookAccountId?: string }
  ) => Promise<ServiceResult<Post>>;
  resetDraftSlot: (slotNumber: number) => Promise<ServiceResult<Post>>;
  savePostTemplate: (req: SavePostTemplateRequest) => Promise<ServiceResult<Post>>;
  deleteSavedPost: (postId: string) => Promise<ServiceResult<void>>;
  // Group & Collection actions
  createGroup: (req: UpsertGroupRequest) => Promise<ServiceResult<FacebookGroup>>;
  updateGroup: (groupId: string, req: UpsertGroupRequest) => Promise<ServiceResult<FacebookGroup>>;
  deleteGroup: (groupId: string) => Promise<ServiceResult<void>>;
  importGroups: (
    rows: UpsertGroupRequest[]
  ) => Promise<ServiceResult<{ inserted: FacebookGroup[]; skippedCount: number }>>;
  createCollection: (name: string, groupIds: string[]) => Promise<ServiceResult<GroupCollection>>;
  renameCollection: (collectionId: string, name: string) => Promise<ServiceResult<GroupCollection>>;
  setCollectionGroups: (collectionId: string, groupIds: string[]) => Promise<ServiceResult<void>>;
  deleteCollection: (collectionId: string) => Promise<ServiceResult<void>>;
  // Task actions
  createTask: (req: CreatePublishingTaskRequest) => Promise<ServiceResult<PublishingTask>>;
  rescheduleTask: (req: RescheduleTaskRequest) => Promise<ServiceResult<PublishingTask>>;
  triggerDueScheduledTaskDemo: (taskId: string) => Promise<ServiceResult<PublishingTask>>;
  pauseTask: (taskId: string) => Promise<ServiceResult<PublishingTask>>;
  resumeTask: (taskId: string) => Promise<ServiceResult<PublishingTask>>;
  cancelTask: (taskId: string) => Promise<ServiceResult<PublishingTask>>;
  confirmTaskItem: (req: ConfirmTaskItemRequest) => Promise<ServiceResult<PublishingTask>>;
  retryTaskItem: (taskId: string, itemId: string) => Promise<ServiceResult<PublishingTask>>;
  retryFailedItems: (taskId: string) => Promise<ServiceResult<PublishingTask>>;
  deleteTask: (taskId: string) => Promise<ServiceResult<{ deletedIds: string[] }>>;
  deleteTasks: (taskIds: string[]) => Promise<ServiceResult<{ deletedIds: string[] }>>;
  // Account & Device actions
  createManualProfile: (req: CreateManualProfileRequest) => Promise<ServiceResult<FacebookAccount>>;
  simulateDemoOAuthConnect: (
    displayName: string
  ) => Promise<ServiceResult<{ account: FacebookAccount; pages: FacebookPage[] }>>;
  refreshAccountStatus: (accountId: string) => Promise<ServiceResult<FacebookAccount>>;
  disconnectAccount: (accountId: string) => Promise<ServiceResult<FacebookAccount>>;
  deleteAccount: (accountId: string) => Promise<ServiceResult<{ deleted: boolean; id: string }>>;
  syncPages: (accountId: string) => Promise<ServiceResult<{ pages: FacebookPage[]; message: string }>>;
  connectExtensionDevice: (deviceName: string) => Promise<ServiceResult<ExtensionDevice>>;
  checkDeviceConnection: (deviceId: string) => Promise<ServiceResult<ExtensionDevice>>;
  revokeDevice: (deviceId: string) => Promise<ServiceResult<ExtensionDevice>>;
  // Billing actions
  createPaymentOrder: (req: CreatePaymentOrderRequest) => Promise<ServiceResult<PaymentOrder>>;
  checkOrderStatus: (orderId: string) => Promise<ServiceResult<PaymentOrder>>;
  cancelPaymentOrder: (orderId: string) => Promise<ServiceResult<PaymentOrder>>;
  // Admin actions
  adminUpdateUser: (req: AdminUpdateUserRequest) => Promise<ServiceResult<User>>;
  adminUpsertPlan: (req: UpsertPlanRequest) => Promise<ServiceResult<Plan>>;
  adminConfirmPaymentDemo: (
    req: AdminConfirmPaymentRequest
  ) => Promise<ServiceResult<{ order: PaymentOrder; subscription: Subscription }>>;
}

const AppContext = createContext<AppContextValue | null>(null);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // Tear-free subscription to immutable structural-sharing snapshots
  const storeSnapshot = useSyncExternalStore(
    mockAppService.subscribe,
    mockAppService.getStoreSnapshot,
    mockAppService.getStoreSnapshot
  );
  const { db, currentUserId, schemaMigrationNotice } = storeSnapshot;
  const network = storeSnapshot as typeof storeSnapshot & { freeAccess?: boolean; workspaceLoaded?: boolean; loading?: boolean; error?: string | null; pending?: number; adminStats?: any };
  const freeAccess = !IS_DEMO_MODE && network.freeAccess === true;
  const workspaceLoaded = IS_DEMO_MODE ? true : Boolean(network.workspaceLoaded);

  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const addToast = useCallback((type: ToastType, title: string, description?: string) => {
    const id = generateId();
    setToasts((prev) => [...prev.slice(-4), { id, type, title, description }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const currentUser = useMemo(
    () => (currentUserId ? db.users.find((u) => u.id === currentUserId) ?? null : null),
    [db.users, currentUserId]
  );

  const userId = currentUser?.id ?? null;

  // Strictly user-scoped slices — depend directly on immutable slice references
  const accounts = useMemo(
    () => (userId ? db.accounts.filter((a) => a.userId === userId) : []),
    [db.accounts, userId]
  );
  const pages = useMemo(
    () => (userId ? db.pages.filter((p) => p.userId === userId) : []),
    [db.pages, userId]
  );
  const groups = useMemo(
    () => (userId ? db.groups.filter((g) => g.userId === userId) : []),
    [db.groups, userId]
  );
  const collections = useMemo(
    () => (userId ? db.collections.filter((c) => c.userId === userId) : []),
    [db.collections, userId]
  );
  const collectionItems = useMemo(() => {
    if (!userId) return [];
    const colIds = new Set(collections.map((c) => c.id));
    return db.collectionItems.filter((ci) => colIds.has(ci.collectionId));
  }, [db.collectionItems, userId, collections]);

  const draftPosts = useMemo(() => {
    if (!userId) return [];
    return db.posts
      .filter((p) => p.userId === userId && p.status === 'DRAFT' && p.slotNumber !== null)
      .sort((a, b) => (a.slotNumber ?? 0) - (b.slotNumber ?? 0));
  }, [db.posts, userId]);

  const savedPosts = useMemo(() => {
    if (!userId) return [];
    return db.posts
      .filter((p) => p.userId === userId && p.status === 'SAVED')
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  }, [db.posts, userId]);

  const tasks = useMemo(() => {
    if (!userId) return [];
    return db.tasks
      .filter((t) => t.userId === userId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [db.tasks, userId]);

  const devices = useMemo<DeviceViewModel[]>(() => {
    if (!userId) return [];
    return db.devices
      .filter((d) => d.userId === userId)
      .map((d) => ({
        ...d,
        connectionStatus: computeDeviceConnectionStatus(d),
      }));
  }, [db.devices, userId]);

  const orders = useMemo(() => {
    if (!userId) return [];
    return db.orders
      .filter((o) => o.userId === userId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [db.orders, userId]);

  const plans = useMemo(() => [...db.plans], [db.plans]);
  const activePlans = useMemo(() => db.plans.filter((p) => p.isActive), [db.plans]);

  const subscription = useMemo(() => {
    if (!userId) return null;
    const userSubs = db.subscriptions
      .filter((s) => s.userId === userId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return userSubs[0] ?? null;
  }, [db.subscriptions, userId]);

  const currentPlan = useMemo(() => {
    if (!subscription) return null;
    return db.plans.find((p) => p.id === subscription.planId) ?? null;
  }, [db.plans, subscription]);

  const usageSummary = useMemo(
    () =>
      ({ ...computeSubscriptionUsage({
        subscription,
        plan: currentPlan,
        accounts,
        groups,
        tasks,
      }), ...(freeAccess ? { isActive: true, accountsLimit: FREE_ACCESS_LIMITS.maxFacebookAccounts,
        groupsLimit: FREE_ACCESS_LIMITS.maxSavedGroups, scheduledTasksLimit: FREE_ACCESS_LIMITS.maxScheduledTasks } : {}) }),
    [subscription, currentPlan, accounts, groups, tasks, freeAccess]
  );

  const isAdmin = currentUser?.role === 'ADMIN';

  const dismissSchemaMigrationNotice = useCallback(() => {
    mockAppService.dismissSchemaMigrationNotice();
  }, []);

  const isMediaReferenced = useCallback((mediaId: string) => {
    return mockAppService.isMediaReferenced(mediaId);
  }, []);

  // Auth actions
  const login = useCallback(async (req: LoginRequest): Promise<ServiceResult<User>> => {
    const res = await mockAppService.login(req);
    if (!res.ok || !res.data) return { ok: false, error: res.error, code: res.code };
    return { ok: true, data: res.data.user };
  }, []);

  const loginAsDemoUser = useCallback(async (targetUserId: string): Promise<ServiceResult<User>> => {
    const res = await mockAppService.loginAsDemoUser(targetUserId);
    if (!res.ok || !res.data) return { ok: false, error: res.error, code: res.code };
    return { ok: true, data: res.data.user };
  }, []);

  const register = useCallback(async (req: RegisterRequest): Promise<ServiceResult<User>> => {
    const res = await mockAppService.register(req);
    if (!res.ok || !res.data) return { ok: false, error: res.error, code: res.code };
    return { ok: true, data: res.data.user };
  }, []);

  const forgotPassword = useCallback(async (req: ForgotPasswordRequest) => {
    return await mockAppService.forgotPassword(req);
  }, []);

  const resetPassword = useCallback(async (req: ResetPasswordRequest) => {
    return await mockAppService.resetPassword(req);
  }, []);

  const changePassword = useCallback(
    async (req: ChangePasswordRequest) => {
      if (!userId) return { ok: false, error: 'Chưa đăng nhập.' };
      return await mockAppService.changePassword(userId, req);
    },
    [userId]
  );

  const logout = useCallback(async () => {
    await mockAppService.logout();
  }, []);

  const resetDemoData = useCallback(() => {
    mockAppService.resetDemoDatabase();
    addToast('info', 'Đã đặt lại dữ liệu DEMO', 'Toàn bộ dữ liệu mẫu đã được khôi phục về mặc định.');
  }, [addToast]);

  // Post actions
  const updateDraftSlot = useCallback(
    async (
      slotNumber: number,
      patch: { content?: string; linkUrl?: string | null; media?: MediaAttachment[]; facebookAccountId?: string }
    ) => {
      if (!userId) return { ok: false, error: 'Chưa đăng nhập.' };
      return await mockAppService.updateDraftSlot(userId, slotNumber, patch);
    },
    [userId]
  );

  const resetDraftSlot = useCallback(
    async (slotNumber: number) => {
      if (!userId) return { ok: false, error: 'Chưa đăng nhập.' };
      return await mockAppService.resetDraftSlot(userId, slotNumber);
    },
    [userId]
  );

  const savePostTemplate = useCallback(
    async (req: SavePostTemplateRequest) => {
      if (!userId) return { ok: false, error: 'Chưa đăng nhập.' };
      return await mockAppService.savePostTemplate(userId, req);
    },
    [userId]
  );

  const deleteSavedPost = useCallback(
    async (postId: string) => {
      if (!userId) return { ok: false, error: 'Chưa đăng nhập.' };
      return await mockAppService.deleteSavedPost(userId, postId);
    },
    [userId]
  );

  // Group & Collection actions
  const createGroup = useCallback(
    async (req: UpsertGroupRequest) => {
      if (!userId) return { ok: false, error: 'Chưa đăng nhập.' };
      return await mockAppService.createGroup(userId, req);
    },
    [userId]
  );

  const updateGroup = useCallback(
    async (groupId: string, req: UpsertGroupRequest) => {
      if (!userId) return { ok: false, error: 'Chưa đăng nhập.' };
      return await mockAppService.updateGroup(userId, groupId, req);
    },
    [userId]
  );

  const deleteGroup = useCallback(
    async (groupId: string) => {
      if (!userId) return { ok: false, error: 'Chưa đăng nhập.' };
      return await mockAppService.deleteGroup(userId, groupId);
    },
    [userId]
  );

  const importGroups = useCallback(
    async (rows: UpsertGroupRequest[]) => {
      if (!userId) return { ok: false, error: 'Chưa đăng nhập.' };
      return await mockAppService.importGroups(userId, rows);
    },
    [userId]
  );

  const createCollection = useCallback(
    async (name: string, groupIds: string[]) => {
      if (!userId) return { ok: false, error: 'Chưa đăng nhập.' };
      return await mockAppService.createCollection(userId, name, groupIds);
    },
    [userId]
  );

  const renameCollection = useCallback(
    async (collectionId: string, name: string) => {
      if (!userId) return { ok: false, error: 'Chưa đăng nhập.' };
      return await mockAppService.renameCollection(userId, collectionId, name);
    },
    [userId]
  );

  const setCollectionGroups = useCallback(
    async (collectionId: string, groupIds: string[]) => {
      if (!userId) return { ok: false, error: 'Chưa đăng nhập.' };
      return await mockAppService.setCollectionGroups(userId, collectionId, groupIds);
    },
    [userId]
  );

  const deleteCollection = useCallback(
    async (collectionId: string) => {
      if (!userId) return { ok: false, error: 'Chưa đăng nhập.' };
      return await mockAppService.deleteCollection(userId, collectionId);
    },
    [userId]
  );

  // Task actions
  const createTask = useCallback(
    async (req: CreatePublishingTaskRequest) => {
      if (!userId) return { ok: false, error: 'Chưa đăng nhập.' };
      return await mockAppService.createTask(userId, req);
    },
    [userId]
  );

  const rescheduleTask = useCallback(
    async (req: RescheduleTaskRequest) => {
      if (!userId) return { ok: false, error: 'Chưa đăng nhập.' };
      return await mockAppService.rescheduleTask(userId, req);
    },
    [userId]
  );

  const triggerDueScheduledTaskDemo = useCallback(
    async (taskId: string) => {
      if (!userId) return { ok: false, error: 'Chưa đăng nhập.' };
      return await mockAppService.triggerDueScheduledTaskDemo(userId, taskId);
    },
    [userId]
  );

  const pauseTask = useCallback(
    async (taskId: string) => {
      if (!userId) return { ok: false, error: 'Chưa đăng nhập.' };
      return await mockAppService.pauseTask(userId, taskId);
    },
    [userId]
  );

  const resumeTask = useCallback(
    async (taskId: string) => {
      if (!userId) return { ok: false, error: 'Chưa đăng nhập.' };
      return await mockAppService.resumeTask(userId, taskId);
    },
    [userId]
  );

  const cancelTask = useCallback(
    async (taskId: string) => {
      if (!userId) return { ok: false, error: 'Chưa đăng nhập.' };
      return await mockAppService.cancelTask(userId, taskId);
    },
    [userId]
  );

  const confirmTaskItem = useCallback(
    async (req: ConfirmTaskItemRequest) => {
      if (!userId) return { ok: false, error: 'Chưa đăng nhập.' };
      return await mockAppService.confirmTaskItem(userId, req);
    },
    [userId]
  );

  const retryTaskItem = useCallback(
    async (taskId: string, itemId: string) => {
      if (!userId) return { ok: false, error: 'Chưa đăng nhập.' };
      return await mockAppService.retryTaskItem(userId, taskId, itemId);
    },
    [userId]
  );

  const retryFailedItems = useCallback(
    async (taskId: string) => {
      if (!userId) return { ok: false, error: 'Chưa đăng nhập.' };
      return await mockAppService.retryFailedItems(userId, taskId);
    },
    [userId]
  );

  const deleteTasks = useCallback(
    async (taskIds: string[]) => {
      if (!userId) return { ok: false, error: 'Chưa đăng nhập.' };
      return await mockAppService.deleteTasks(userId, taskIds);
    },
    [userId]
  );

  const deleteTask = useCallback(
    async (taskId: string) => deleteTasks([taskId]),
    [deleteTasks]
  );

  // Account & Device actions
  const createManualProfile = useCallback(
    async (req: CreateManualProfileRequest) => {
      if (!userId) return { ok: false, error: 'Chưa đăng nhập.' };
      return await mockAppService.createManualProfile(userId, req);
    },
    [userId]
  );

  const simulateDemoOAuthConnect = useCallback(
    async (displayName: string) => {
      if (!userId) return { ok: false, error: 'Chưa đăng nhập.' };
      return await mockAppService.simulateDemoOAuthConnect(userId, displayName);
    },
    [userId]
  );

  const refreshAccountStatus = useCallback(
    async (accountId: string) => {
      if (!userId) return { ok: false, error: 'Chưa đăng nhập.' };
      return await mockAppService.refreshAccountStatus(userId, accountId);
    },
    [userId]
  );

  const disconnectAccount = useCallback(
    async (accountId: string) => {
      if (!userId) return { ok: false, error: 'Chưa đăng nhập.' };
      return await mockAppService.disconnectAccount(userId, accountId);
    },
    [userId]
  );

  const deleteAccount = useCallback(
    async (accountId: string) => {
      if (!userId) return { ok: false, error: 'Chưa đăng nhập.' };
      return await mockAppService.deleteAccount(userId, accountId);
    },
    [userId]
  );

  const syncPages = useCallback(
    async (accountId: string) => {
      if (!userId) return { ok: false, error: 'Chưa đăng nhập.' };
      return await mockAppService.syncPages(userId, accountId);
    },
    [userId]
  );

  const connectExtensionDevice = useCallback(
    async (deviceName: string) => {
      if (!userId) return { ok: false, error: 'Chưa đăng nhập.' };
      return await mockAppService.connectExtensionDevice(userId, deviceName);
    },
    [userId]
  );

  const checkDeviceConnection = useCallback(
    async (deviceId: string) => {
      if (!userId) return { ok: false, error: 'Chưa đăng nhập.' };
      return await mockAppService.checkDeviceConnection(userId, deviceId);
    },
    [userId]
  );

  const revokeDevice = useCallback(
    async (deviceId: string) => {
      if (!userId) return { ok: false, error: 'Chưa đăng nhập.' };
      return await mockAppService.revokeDevice(userId, deviceId);
    },
    [userId]
  );

  // Billing actions
  const createPaymentOrder = useCallback(
    async (req: CreatePaymentOrderRequest) => {
      if (!userId) return { ok: false, error: 'Chưa đăng nhập.' };
      return await mockAppService.createPaymentOrder(userId, req);
    },
    [userId]
  );

  const checkOrderStatus = useCallback(
    async (orderId: string) => {
      if (!userId) return { ok: false, error: 'Chưa đăng nhập.' };
      return await mockAppService.checkOrderStatus(userId, orderId);
    },
    [userId]
  );

  const cancelPaymentOrder = useCallback(
    async (orderId: string) => {
      if (!userId) return { ok: false, error: 'Chưa đăng nhập.' };
      return await mockAppService.cancelPaymentOrder(userId, orderId);
    },
    [userId]
  );

  // Admin actions
  const adminUpdateUser = useCallback(
    async (req: AdminUpdateUserRequest) => {
      if (!userId) return { ok: false, error: 'Chưa đăng nhập.' };
      return await mockAppService.updateUser(userId, req);
    },
    [userId]
  );

  const adminUpsertPlan = useCallback(
    async (req: UpsertPlanRequest) => {
      if (!userId) return { ok: false, error: 'Chưa đăng nhập.' };
      return await mockAppService.upsertPlan(userId, req);
    },
    [userId]
  );

  const adminConfirmPaymentDemo = useCallback(
    async (req: AdminConfirmPaymentRequest) => {
      if (!userId) return { ok: false, error: 'Chưa đăng nhập.' };
      return await mockAppService.confirmPaymentOrderDemo(userId, req);
    },
    [userId]
  );

  const value: AppContextValue = {
    connectionLoading: !IS_DEMO_MODE && Boolean(network.loading),
    workspaceLoaded,
    connectionError: !IS_DEMO_MODE ? network.error ?? null : null,
    networkPending: !IS_DEMO_MODE && Boolean(network.pending),
    adminStats: network.adminStats,
    retryConnection: async () => {
      if (IS_DESKTOP_APP) {
        await (mockAppService as unknown as { initializeDesktop?: () => Promise<void> }).initializeDesktop?.();
        return;
      }
      await apiAppService.flushDrafts();
      await apiAppService.reload();
    },
    currentUser,
    schemaMigrationNotice,
    dismissSchemaMigrationNotice,
    accounts,
    pages,
    groups,
    collections,
    collectionItems,
    draftPosts,
    savedPosts,
    tasks,
    devices,
    orders,
    plans,
    activePlans,
    subscription,
    currentPlan,
    usageSummary,
    freeAccess,
    allUsers: isAdmin ? db.users : [],
    allSubscriptions: isAdmin ? db.subscriptions : [],
    allOrders: isAdmin ? db.orders : [],
    allTasks: isAdmin ? db.tasks : [],
    allAccounts: isAdmin ? db.accounts : [],
    allGroups: isAdmin ? db.groups : [],
    allAuditLogs: isAdmin ? db.auditLogs : [],
    isMediaReferenced,
    toasts,
    addToast,
    dismissToast,
    login,
    loginAsDemoUser,
    register,
    forgotPassword,
    resetPassword,
    changePassword,
    logout,
    resetDemoData,
    updateDraftSlot,
    resetDraftSlot,
    savePostTemplate,
    deleteSavedPost,
    createGroup,
    updateGroup,
    deleteGroup,
    importGroups,
    createCollection,
    renameCollection,
    setCollectionGroups,
    deleteCollection,
    createTask,
    rescheduleTask,
    triggerDueScheduledTaskDemo,
    pauseTask,
    resumeTask,
    cancelTask,
    confirmTaskItem,
    retryTaskItem,
    retryFailedItems,
    deleteTask,
    deleteTasks,
    createManualProfile,
    simulateDemoOAuthConnect,
    refreshAccountStatus,
    disconnectAccount,
    deleteAccount,
    syncPages,
    connectExtensionDevice,
    checkDeviceConnection,
    revokeDevice,
    createPaymentOrder,
    checkOrderStatus,
    cancelPaymentOrder,
    adminUpdateUser,
    adminUpsertPlan,
    adminConfirmPaymentDemo,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error('useApp must be used inside AppProvider');
  }
  return ctx;
}
