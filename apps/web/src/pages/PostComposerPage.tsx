import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AvatarImage } from '../components/AvatarImage';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { MediaPreview } from '../components/MediaPreview';
import { TaskDrawer } from '../components/TaskDrawer';
import { CollectionModal } from '../components/composer/CollectionModal';
import {
  ConfirmPublishModal,
  type PreviewPublishPair,
} from '../components/composer/ConfirmPublishModal';
import { CsvImportModal } from '../components/composer/CsvImportModal';
import { GroupFormModal } from '../components/composer/GroupFormModal';
import { FacebookGroupsImportModal } from '../components/composer/FacebookGroupsImportModal';
import { buildSavedProfilePlan, composerStorageKey, readProfileComposer, validateParallelProfiles, type ProfileComposerSettings } from '../utils/profileComposer';
import { shuffleArray } from '@fb-marketing-pro/shared';
import {
  cacheMediaInExtension,
  clearExtensionSafetyLock,
  getExtensionSyncStatus,
  openFacebookGroupsJoins,
  scanGroupsWithMeta,
  setExtensionAntiSpam,
  setExtensionGroupsPerBatch,
  setExtensionLoopConfig,
  setExtensionPostDelay,
  startExtensionTaskQueue,
  stopExtensionTaskQueue,
  type ExtensionSyncStatus,
} from '../services/extensionBridge';
import { demoMediaStorage, localMediaStorage } from '../services/mediaStorage';
import { apiClient } from '../services/apiClient';
import { IS_DEMO_MODE, IS_DESKTOP_APP } from '../config/demoConfig';
import { getDesktopBridge } from '../services/desktopBridge';
import { useApp } from '../state/AppContext';
import { useAuthModal } from '../state/AuthModalContext';
import type {
  FacebookGroup,
  GroupCollection,
  MediaAttachment,
  Post,
  PublishingTask,
  TaskTargetType,
} from '../types/domain';
import {
  TASK_ITEM_STATUS_META,
  TASK_STATUS_META,
  canCancelTask,
  canPauseTask,
  canResumeTask,
  getTaskProgress,
} from '../utils/taskStatus';
import { exportGroupsToCsv } from '../utils/csv';
import {
  formatVietnamDateTime,
  getDefaultFutureLocalDateTime,
  isFutureTimestamp,
  vietnamDatetimeLocalToIso,
} from '../utils/dateTime';
import { formatFileSize, formatMemberCount, generateId } from '../utils/formatters';
import { optimizeImageForUpload } from '../utils/imageOptimizer';
import {
  findDuplicateGroup,
  hasPublishableContent,
  MAX_MEDIA_PER_POST,
  validateMediaFileInput,
  validatePostForPublish,
} from '../utils/validation';

export const PostComposerPage: React.FC = () => {
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [facebookGroupsOpen, setFacebookGroupsOpen] = useState(false);
  const [postDelayMinutes, setPostDelayMinutes] = useState<number>(2);
  const [groupsPerBatch, setGroupsPerBatch] = useState<number>(1);
  const [antiSpamEnabled, setAntiSpamEnabled] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('fb_post_pro_anti_spam_v1') !== 'false';
    } catch {
      return true;
    }
  });
  const [autoStartExtension, setAutoStartExtension] = useState<boolean>(true);
  const [loopEnabled, setLoopEnabled] = useState<boolean>(false);
  const [loopDelayMinutes, setLoopDelayMinutes] = useState<number>(10);
  const draftContentRef = useRef<HTMLTextAreaElement | null>(null);
  const [syncStatus, setSyncStatus] = useState<ExtensionSyncStatus | null>(null);
  const [scanningGroups, setScanningGroups] = useState(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const initializedDelayRef = useRef(false);
  const navigate = useNavigate();
  const {
    currentUser,
    workspaceLoaded,
    retryConnection,
    accounts,
    pages,
    groups,
    collections,
    collectionItems,
    draftPosts: allDraftPosts,
    savedPosts,
    tasks,
    usageSummary,
    addToast,
    updateDraftSlot: updateDraftSlotBase,
    savePostTemplate,
    deleteSavedPost,
    createGroup,
    updateGroup,
    deleteGroup,
    importGroups,
    createCollection,
    renameCollection,
    deleteCollection,
    createTask,
    pauseTask,
    resumeTask,
    cancelTask,
    retryFailedItems,
  } = useApp();

  // Separate editing slot vs explicitly selected drafts for publishing
  const [activeSlotNumber, setActiveSlotNumber] = useState<number>(1);
  const [selectedDraftIds, setSelectedDraftIds] = useState<string[]>([]);
  const initializedUserRef = useRef<string | null>(null);

  // Account & Destination mode
  const [selectedAccountId, setSelectedAccountId] = useState<string>(
    () => {
      if (IS_DESKTOP_APP) try { const saved = localStorage.getItem(`fbpostpro_last_profile_v1:${currentUser?.id}`); if (saved) return saved; } catch {}
      return accounts.find((a) => a.status !== 'DISCONNECTED')?.id ?? accounts[0]?.id ?? '';
    }
  );
  const [targetType, setTargetType] = useState<TaskTargetType>('GROUP');
  const draftPosts = useMemo(() => allDraftPosts.filter(post => IS_DESKTOP_APP ? post.facebookAccountId === selectedAccountId : !post.facebookAccountId), [allDraftPosts, selectedAccountId]);
  const updateDraftSlot = (slot: number, patch: { content?: string; linkUrl?: string | null; media?: MediaAttachment[] }) => updateDraftSlotBase(slot, { ...patch, ...(IS_DESKTOP_APP ? { facebookAccountId: selectedAccountId } : {}) });
  const resetDraftSlot = (slot: number) => updateDraftSlot(slot, { content: '', linkUrl: null, media: [] });
  const [profileSettings, setProfileSettings] = useState<Record<string, ProfileComposerSettings>>({});
  const [profileSettingsLoaded, setProfileSettingsLoaded] = useState(!IS_DESKTOP_APP);
  const [hydratedProfile, setHydratedProfile] = useState('');
  const [profileSaveError, setProfileSaveError] = useState('');
  const saveGeneration = useRef(0);
  const profileScope = IS_DESKTOP_APP ? `${currentUser?.id ?? ''}:${selectedAccountId}` : currentUser?.id ?? '';
  const [parallelAccountIds, setParallelAccountIds] = useState<string[]>([]);
  const parallelSelectionTouched = useRef(false);
  const [parallelStartBusy, setParallelStartBusy] = useState(false);
  const [multiPanelOpen, setMultiPanelOpen] = useState(false);
  const [multiDelayMinutes, setMultiDelayMinutes] = useState(5);
  const [multiLoopEnabled, setMultiLoopEnabled] = useState(false);
  const [multiLoopDelayMinutes, setMultiLoopDelayMinutes] = useState(30);
  const [multiSettingsUser, setMultiSettingsUser] = useState('');
  const parallelBatch = useRef<{ key: string; fingerprint: string; ids: Map<string, string> } | null>(null);

  // Per-draft destination assignments (strictly avoids implicit Cartesian multiplication)
  const [groupIdsByDraftId, setGroupIdsByDraftId] = useState<Record<string, string[]>>({});
  const [pageIdsByDraftId, setPageIdsByDraftId] = useState<Record<string, string[]>>({});

  // Group filtering
  const [groupSearch, setGroupSearch] = useState('');
  const [activeCollectionId, setActiveCollectionId] = useState<string>('ALL');
  const [approvalFilter, setApprovalFilter] = useState<'ALL' | 'YES' | 'NO' | 'UNKNOWN'>('ALL');

  // Schedule controls
  const [publishMode, setPublishMode] = useState<'NOW' | 'SCHEDULE'>('NOW');
  const [scheduleLocal, setScheduleLocal] = useState<string>(() =>
    getDefaultFutureLocalDateTime()
  );

  // Modals & Popovers
  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState<FacebookGroup | null>(null);
  const [deletingGroup, setDeletingGroup] = useState<FacebookGroup | null>(null);
  const [csvModalOpen, setCsvModalOpen] = useState(false);
  const [collectionModalOpen, setCollectionModalOpen] = useState(false);
  const [editingCollection, setEditingCollection] = useState<GroupCollection | null>(null);
  const [deletingCollection, setDeletingCollection] = useState<GroupCollection | null>(null);
  const [saveTemplateOpen, setSaveTemplateOpen] = useState(false);
  const [templateName, setTemplateName] = useState('');
  const [showSavedDrawer, setShowSavedDrawer] = useState(false);
  const [resetSlotConfirmOpen, setResetSlotConfirmOpen] = useState(false);

  // Publish confirmation modal & idempotency key per confirm session
  const [confirmModalOpen, setConfirmModalOpen] = useState(false);
  const [pendingPairs, setPendingPairs] = useState<PreviewPublishPair[]>([]);
  const [pendingIdempotencyKey, setPendingIdempotencyKey] = useState<string>('');
  const [pendingScheduledIso, setPendingScheduledIso] = useState<string | null>(null);

  // Inline immediate-publish controller state (kept on /post instead of leaving to /dashboard)
  const [liveTaskId, setLiveTaskId] = useState<string | null>(null);
  const [dismissedTaskId, setDismissedTaskId] = useState<string | null>(null);
  const [drawerTaskId, setDrawerTaskId] = useState<string | null>(null);
  const [taskActionBusy, setTaskActionBusy] = useState(false);
  const [cancellingLiveTaskOpen, setCancellingLiveTaskOpen] = useState(false);
  const [showExtraSlots, setShowExtraSlots] = useState(false);
  const [guestDraftContentBySlot, setGuestDraftContentBySlot] = useState<
    Record<number, { content: string; linkUrl: string | null }>
  >({});

  const { openAuthModal } = useAuthModal();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const currentProfileSettings: ProfileComposerSettings = { activeSlotNumber, selectedDraftIds, groupIdsByDraftId, pageIdsByDraftId, postDelayMinutes, groupsPerBatch, antiSpamEnabled, loopEnabled, loopDelayMinutes, groupSearch, activeCollectionId, approvalFilter, showExtraSlots };

  useEffect(() => {
    if (!IS_DESKTOP_APP || !workspaceLoaded) return;
    let mounted = true;
    void getDesktopBridge()?.getAccountConfigs().then(configs => {
      if (!mounted) return;
      setProfileSettings(Object.fromEntries(Object.entries(configs).filter(([, config]) => config.composerSettings).map(([id, config]) => [id, config.composerSettings!])));
      setProfileSettingsLoaded(true);
    }).catch(() => { if (mounted) setProfileSaveError('Chưa đọc được cấu hình hồ sơ. Hãy mở lại trang trước khi chỉnh sửa.'); });
    return () => { mounted = false; };
  }, [workspaceLoaded]);
  useEffect(() => {
    if (!IS_DESKTOP_APP || !workspaceLoaded || !currentUser?.id) return;
    try {
      const saved = JSON.parse(localStorage.getItem(`fbpostpro_multi_settings_v1:${currentUser.id}`) ?? 'null');
      if (saved) {
        const minutes = (value: unknown, fallback: number) => typeof value === 'number' && Number.isFinite(value) ? Math.max(1, Math.min(1440, Math.round(value))) : fallback;
        setMultiDelayMinutes(minutes(saved.minutes, 5)); setMultiLoopDelayMinutes(minutes(saved.loopDelayMinutes, 30)); setMultiLoopEnabled(saved.loopEnabled === true);
        if (Array.isArray(saved.accountIds)) { parallelSelectionTouched.current = true; setParallelAccountIds(saved.accountIds.filter((id: unknown) => typeof id === 'string' && accounts.some(account => account.id === id))); }
      }
    } catch {}
    setMultiSettingsUser(currentUser.id);
  }, [currentUser?.id, workspaceLoaded]);
  useEffect(() => {
    if (!currentUser?.id || multiSettingsUser !== currentUser.id) return;
    try { localStorage.setItem(`fbpostpro_multi_settings_v1:${currentUser.id}`, JSON.stringify({ accountIds: parallelAccountIds, minutes: multiDelayMinutes, loopEnabled: multiLoopEnabled, loopDelayMinutes: multiLoopDelayMinutes })); } catch {}
  }, [currentUser?.id, multiSettingsUser, parallelAccountIds, multiDelayMinutes, multiLoopEnabled, multiLoopDelayMinutes]);

  const requireAuth = (reason?: string) => {
    if (currentUser) return true;
    openAuthModal({
      mode: 'login',
      reason: reason ?? 'Đăng nhập để sử dụng đầy đủ công cụ FB POST PRO.',
    });
    return false;
  };

  const preparedProfiles = accounts.filter(account => account.connectionType === 'MANUAL_PROFILE' && account.status !== 'DISCONNECTED').map(account => {
    const owned = allDraftPosts.filter(post => post.facebookAccountId === account.id);
    const settings = account.id === selectedAccountId && hydratedProfile === profileScope
      ? currentProfileSettings : readProfileComposer(localStorage, currentUser?.id ?? '', account.id, owned, allDraftPosts.filter(post => !post.facebookAccountId), profileSettings[account.id]);
    try { return { account, plan: buildSavedProfilePlan(account, owned, groups, settings), error: '' }; }
    catch (cause) { return { account, plan: null, error: (cause as Error).message }; }
  });
  const readyProfileIds = preparedProfiles.filter(profile => profile.plan).map(profile => profile.account.id).join('|');
  useEffect(() => {
    if (!parallelSelectionTouched.current && !parallelAccountIds.length && readyProfileIds.split('|').filter(Boolean).length >= 2) {
      setParallelAccountIds(readyProfileIds.split('|').slice(0, 2));
    }
  }, [readyProfileIds, parallelAccountIds.length]);

  const handleStartPreparedParallel = async () => {
    if (parallelStartBusy || !requireAuth()) return;
    setParallelStartBusy(true);
    try {
      const desktop = getDesktopBridge();
      if (!desktop || !profileSettingsLoaded) throw Error('Chưa đọc xong cấu hình hồ sơ.');
      const plans = parallelAccountIds.map(id => {
        const entry = preparedProfiles.find(profile => profile.account.id === id);
        if (!entry?.plan) throw Error(`${entry?.account.displayName ?? 'Hồ sơ'}: ${entry?.error ?? 'Không còn khả dụng'}`);
        return entry.plan;
      });
      validateParallelProfiles(plans);
      const status = await desktop.getRunnerStatus();
      setSyncStatus(status);
      if (status.queue?.active || status.activeAccountIds?.length) throw Error('Hãy bấm Dừng hàng đợi hiện tại và chờ dừng xong trước khi bắt đầu đợt mới.');
      if (status.safetyLock?.locked) throw Error(status.safetyLock.message);
      const fingerprint = JSON.stringify(plans.map(plan => ({ accountId: plan.account.id, antiSpam: plan.settings.antiSpamEnabled, pairs: plan.pairs.map(pair => ({ groupId: pair.group.id, url: pair.group.groupUrl, postId: pair.post.id, content: pair.post.content, link: pair.post.linkUrl, media: pair.post.media })) })));
      if (parallelBatch.current?.ids.size && parallelBatch.current.fingerprint !== fingerprint) throw Error('Cấu hình đã thay đổi sau khi lưu một phần tác vụ. Bấm Bỏ đợt đang chuẩn bị trước khi tạo đợt mới.');
      if (!parallelBatch.current || parallelBatch.current.fingerprint !== fingerprint) parallelBatch.current = { key: generateId(), fingerprint, ids: new Map() };
      const batch = parallelBatch.current;
      for (const plan of plans) {
        await desktop.saveComposerSettings(plan.account.id, plan.settings);
        if (batch.ids.has(plan.account.id)) continue;
        const result = await createTask({
          facebookAccountId: plan.account.id, targetType: 'GROUP', executionMode: 'MANUAL_GROUP', scheduledAt: null,
          idempotencyKey: `profile-parallel-${batch.key}-${plan.account.id}`, antiSpam: plan.settings.antiSpamEnabled,
          pairs: plan.pairs.map(pair => ({ postId: pair.post.id, groupId: pair.group.id, pageId: null })),
        });
        if (!result.ok || !result.data) throw Error(result.error ?? 'Không tạo được tác vụ.');
        batch.ids.set(plan.account.id, result.data.id);
      }
      const taskIds = plans.map(plan => batch.ids.get(plan.account.id)!);
      const accountOptions = Object.fromEntries(plans.map(plan => [batch.ids.get(plan.account.id)!, {
        minutes: multiDelayMinutes, antiSpamEnabled: plan.settings.antiSpamEnabled,
        loopEnabled: false, loopDelayMinutes: multiLoopDelayMinutes,
      }]));
      await desktop.startQueue(taskIds[0], { parallelTaskIds: taskIds, accountOptions, minutes: multiDelayMinutes, loopEnabled: multiLoopEnabled, loopDelayMinutes: multiLoopDelayMinutes });
      parallelBatch.current = null;
      setLiveTaskId(taskIds[0]); setDismissedTaskId(null); setSyncStatus(await desktop.getRunnerStatus());
      addToast('success', 'Đã bắt đầu đăng nhiều TK', 'Dùng bài, ảnh/video và nhóm đã lưu riêng; giãn cách và vòng lặp áp dụng chung cho đợt này.');
    } catch (cause) { addToast('warning', 'Chưa bắt đầu đợt song song', (cause as Error).message); }
    finally { setParallelStartBusy(false); }
  };

  // Keep selectedAccountId valid when accounts list changes (e.g., user switch)
  useEffect(() => {
    if (IS_DESKTOP_APP && !workspaceLoaded) return;
    if (accounts.length === 0) {
      setSelectedAccountId('');
      setPageIdsByDraftId({});
      return;
    }
    if (!accounts.some((a) => a.id === selectedAccountId)) {
      const preferred = accounts.find((a) => a.status !== 'DISCONNECTED') ?? accounts[0];
      setSelectedAccountId(preferred.id);
      setPageIdsByDraftId({});
    }
  }, [accounts, selectedAccountId, workspaceLoaded]);

  // Prune deleted group IDs from all per-draft group assignments once workspace has loaded
  useEffect(() => {
    if (!workspaceLoaded) return;
    const validIds = new Set(groups.filter(group => !IS_DESKTOP_APP || !group.facebookAccountId || group.facebookAccountId === selectedAccountId).map((g) => g.id));
    setGroupIdsByDraftId((prev) => {
      let changed = false;
      const next: Record<string, string[]> = {};
      for (const [draftId, ids] of Object.entries(prev)) {
        const filtered = ids.filter((id) => validIds.has(id));
        if (filtered.length !== ids.length) changed = true;
        if (filtered.length > 0) next[draftId] = filtered;
      }
      return changed ? next : prev;
    });
  }, [groups, workspaceLoaded, selectedAccountId]);

  // Restore user's last active draft slot, selection & destinations (or default to first valid draft)
  useEffect(() => {
    const uid = currentUser?.id ?? null;
    if (!uid || draftPosts.length === 0) return;
    if (IS_DESKTOP_APP) {
      if (!profileSettingsLoaded || initializedUserRef.current === profileScope) return;
      const settings = readProfileComposer(localStorage, uid, selectedAccountId, draftPosts, allDraftPosts.filter(post => !post.facebookAccountId), profileSettings[selectedAccountId]);
      const allowedGroups = new Set(groups.filter(group => !group.facebookAccountId || group.facebookAccountId === selectedAccountId).map(group => group.id));
      settings.groupIdsByDraftId = Object.fromEntries(Object.entries(settings.groupIdsByDraftId).map(([id, ids]) => [id, ids.filter(groupId => allowedGroups.has(groupId))]));
      initializedUserRef.current = profileScope;
      setActiveSlotNumber(settings.activeSlotNumber); setSelectedDraftIds(settings.selectedDraftIds);
      setGroupIdsByDraftId(settings.groupIdsByDraftId); setPageIdsByDraftId(settings.pageIdsByDraftId);
      setPostDelayMinutes(settings.postDelayMinutes); setGroupsPerBatch(settings.groupsPerBatch ?? 1); setAntiSpamEnabled(settings.antiSpamEnabled);
      setLoopEnabled(settings.loopEnabled); setLoopDelayMinutes(settings.loopDelayMinutes);
      setGroupSearch(settings.groupSearch); setActiveCollectionId(settings.activeCollectionId);
      setApprovalFilter(settings.approvalFilter); setShowExtraSlots(settings.showExtraSlots);
      setHydratedProfile(profileScope); setProfileSaveError('');
      return;
    }
    if (initializedUserRef.current === uid) return;
    initializedUserRef.current = uid;

    const validDraftIds = new Set(draftPosts.map((d) => d.id));
    try {
      const raw = localStorage.getItem(`fbpostpro_composer_ui_v1:${uid}`);
      if (raw) {
        const parsed = JSON.parse(raw) as {
          activeSlotNumber?: number;
          selectedDraftIds?: string[];
          groupIdsByDraftId?: Record<string, string[]>;
          pageIdsByDraftId?: Record<string, string[]>;
        };
        if (
          typeof parsed.activeSlotNumber === 'number' &&
          parsed.activeSlotNumber >= 1 &&
          parsed.activeSlotNumber <= 10
        ) {
          setActiveSlotNumber(parsed.activeSlotNumber);
        }
        if (Array.isArray(parsed.selectedDraftIds)) {
          setSelectedDraftIds(parsed.selectedDraftIds.filter((id) => validDraftIds.has(id)));
        }
        if (parsed.groupIdsByDraftId && typeof parsed.groupIdsByDraftId === 'object') {
          const cleanGroups: Record<string, string[]> = {};
          for (const [k, v] of Object.entries(parsed.groupIdsByDraftId)) {
            if (validDraftIds.has(k) && Array.isArray(v)) {
              cleanGroups[k] = v.filter((id): id is string => typeof id === 'string');
            }
          }
          setGroupIdsByDraftId(cleanGroups);
        }
        if (parsed.pageIdsByDraftId && typeof parsed.pageIdsByDraftId === 'object') {
          const cleanPages: Record<string, string[]> = {};
          for (const [k, v] of Object.entries(parsed.pageIdsByDraftId)) {
            if (validDraftIds.has(k) && Array.isArray(v)) {
              cleanPages[k] = v.filter((id): id is string => typeof id === 'string');
            }
          }
          setPageIdsByDraftId(cleanPages);
        }
        return;
      }
    } catch {
      // Ignore corrupt saved UI prefs and initialize cleanly below.
    }

    const firstValid = draftPosts.find((d) => hasPublishableContent(d));
    if (firstValid?.slotNumber) {
      setActiveSlotNumber(firstValid.slotNumber);
    }
    setSelectedDraftIds(firstValid ? [firstValid.id] : []);
    setGroupIdsByDraftId({});
    setPageIdsByDraftId({});
  }, [currentUser?.id, draftPosts, allDraftPosts, profileScope, selectedAccountId, profileSettingsLoaded, profileSettings]);

  // Persist user's active slot & selections across navigation/reloads
  useEffect(() => {
    const uid = currentUser?.id ?? null;
    if (!uid) return;
    if (IS_DESKTOP_APP) {
      if (hydratedProfile !== profileScope || !profileSettingsLoaded) return;
      const settings = currentProfileSettings;
      setProfileSettings(previous => ({ ...previous, [selectedAccountId]: settings }));
      const generation = ++saveGeneration.current;
      void getDesktopBridge()?.saveComposerSettings(selectedAccountId, settings).then(() => {
        if (generation === saveGeneration.current) setProfileSaveError('');
      }).catch(() => { if (generation === saveGeneration.current) setProfileSaveError('Không lưu được cấu hình hồ sơ. Hãy thử lại trước khi đóng ứng dụng.'); });
      return;
    }
    if (initializedUserRef.current !== uid) return;
    try {
      localStorage.setItem(
        `fbpostpro_composer_ui_v1:${uid}`,
        JSON.stringify({
          activeSlotNumber,
          selectedDraftIds,
          groupIdsByDraftId,
          pageIdsByDraftId,
        })
      );
    } catch {
      // Ignore storage quota errors cleanly.
    }
  }, [currentUser?.id, activeSlotNumber, selectedDraftIds, groupIdsByDraftId, pageIdsByDraftId, postDelayMinutes, groupsPerBatch, antiSpamEnabled, loopEnabled, loopDelayMinutes, groupSearch, activeCollectionId, approvalFilter, showExtraSlots, selectedAccountId, hydratedProfile, profileScope, profileSettingsLoaded]);

  const visibleDraftPool: Post[] = useMemo(() => {
    if (currentUser && draftPosts.length > 0) return draftPosts;
    return Array.from({ length: 10 }, (_, idx) => {
      const slot = idx + 1;
      const local = guestDraftContentBySlot[slot];
      return {
        id: `guest-slot-${slot}`,
        userId: 'guest',
        slotNumber: slot,
        status: 'DRAFT',
        savedName: null,
        content: local?.content ?? '',
        linkUrl: local?.linkUrl ?? null,
        media: [],
        createdAt: '',
        updatedAt: '',
      };
    });
  }, [currentUser, draftPosts, guestDraftContentBySlot]);

  const activeDraft: Post | undefined = useMemo(
    () => visibleDraftPool.find((d) => d.slotNumber === activeSlotNumber) ?? visibleDraftPool[0],
    [visibleDraftPool, activeSlotNumber]
  );

  const hasContentInExtraSlots = useMemo(
    () =>
      visibleDraftPool
        .filter((d) => (d.slotNumber ?? 1) > 5)
        .some(
          (d) =>
            hasPublishableContent(d) ||
            selectedDraftIds.includes(d.id) ||
            (groupIdsByDraftId[d.id]?.length ?? 0) > 0 ||
            (pageIdsByDraftId[d.id]?.length ?? 0) > 0
        ),
    [visibleDraftPool, selectedDraftIds, groupIdsByDraftId, pageIdsByDraftId]
  );
  const showingAllSlots = showExtraSlots || activeSlotNumber > 5 || hasContentInExtraSlots;
  const displayedDraftSlots = useMemo(
    () => (showingAllSlots ? visibleDraftPool : visibleDraftPool.slice(0, 5)),
    [showingAllSlots, visibleDraftPool]
  );

  // Groups strictly scoped to selected Facebook profile (plus unassigned legacy groups)
  const profileGroups = useMemo(() => {
    if (!selectedAccountId) return groups;
    return groups.filter((g) => !g.facebookAccountId || g.facebookAccountId === selectedAccountId);
  }, [groups, selectedAccountId]);
  const profileGroupIdSet = useMemo(() => new Set(profileGroups.map((g) => g.id)), [profileGroups]);

  // Fanpages strictly filtered by selectedAccountId
  const accountPages = useMemo(
    () => pages.filter((p) => p.facebookAccountId === selectedAccountId),
    [pages, selectedAccountId]
  );
  const accountPageIdSet = useMemo(() => new Set(accountPages.map((p) => p.id)), [accountPages]);

  const activeDraftId = activeDraft?.id ?? '';
  const selectedGroupIds = useMemo(
    () => (activeDraftId ? (groupIdsByDraftId[activeDraftId] ?? []).filter((id) => profileGroupIdSet.has(id)) : []),
    [groupIdsByDraftId, activeDraftId, profileGroupIdSet]
  );
  const selectedPageIds = useMemo(
    () => (activeDraftId ? (pageIdsByDraftId[activeDraftId] ?? []).filter((id) => accountPageIdSet.has(id)) : []),
    [pageIdsByDraftId, activeDraftId, accountPageIdSet]
  );

  const selectedAccount = useMemo(
    () => accounts.find((a) => a.id === selectedAccountId) ?? null,
    [accounts, selectedAccountId]
  );

  // Load extension sync status, saved posting interval, and live queue/loop state
  useEffect(() => {
    if (IS_DEMO_MODE || !currentUser?.id) {
      setSyncStatus(null);
      return;
    }
    let cancelled = false;
    const refreshStatus = (forceVisible = false) => {
      if (!forceVisible && typeof document !== 'undefined' && document.hidden) return;
      void getExtensionSyncStatus(currentUser.id).then((status) => {
        if (cancelled || !status) return;
        setSyncStatus(status);
        if (!initializedDelayRef.current && !IS_DESKTOP_APP) {
          initializedDelayRef.current = true;
          if (Number.isFinite(status.postDelayMinutes)) {
            setPostDelayMinutes(Math.max(1, Math.min(1440, status.postDelayMinutes)));
          }
          if (status.queue?.active && Number.isFinite(status.queue.loopDelayMinutes)) {
            setLoopEnabled(Boolean(status.queue.loopEnabled));
            setLoopDelayMinutes(Math.max(1, Math.min(1440, status.queue.loopDelayMinutes)));
          }
        }
        const activeQueueTaskId = status.queue?.active
          ? status.queue.taskId ?? status.queue.sourceTaskId
          : null;
        if (activeQueueTaskId) {
          setLiveTaskId((prev) => (prev === activeQueueTaskId ? prev : activeQueueTaskId));
          setDismissedTaskId((prev) => (prev === activeQueueTaskId ? prev : null));
        }
      });
    };
    refreshStatus(true);
    const poll = window.setInterval(() => refreshStatus(false), IS_DESKTOP_APP ? 1500 : 10000);
    const onMessage = (event: MessageEvent) => {
      if (event.origin === window.location.origin && event.data?.type === 'FB_POST_PRO_SYNC_UPDATED') {
        refreshStatus(true);
      }
    };
    const onVisibility = () => {
      if (!document.hidden) refreshStatus(true);
    };
    window.addEventListener('message', onMessage);
    document.addEventListener('visibilitychange', onVisibility);
    const desktop = IS_DESKTOP_APP ? getDesktopBridge() : null;
    const unsubDesktop = desktop
      ? desktop.onEvent((evt) => {
          if (evt.type === 'runner-sync' && evt.runnerStatus) {
            setSyncStatus(evt.runnerStatus);
          }
        })
      : null;
    return () => {
      cancelled = true;
      window.clearInterval(poll);
      window.removeEventListener('message', onMessage);
      document.removeEventListener('visibilitychange', onVisibility);
      unsubDesktop?.();
    };
  }, [currentUser?.id, groups.length, tasks.length, facebookGroupsOpen]);

  useEffect(() => {
    if (!syncStatus?.queue?.active || !syncStatus.queue.nextDueAt) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [syncStatus?.queue?.active, syncStatus?.queue?.nextDueAt]);

  // Many-to-many map: groupId -> GroupCollection[]
  const collectionsByGroupId = useMemo(() => {
    const colMap = new Map(collections.map((c) => [c.id, c]));
    const result = new Map<string, GroupCollection[]>();
    for (const item of collectionItems) {
      const col = colMap.get(item.collectionId);
      if (!col) continue;
      const list = result.get(item.groupId) ?? [];
      list.push(col);
      result.set(item.groupId, list);
    }
    return result;
  }, [collections, collectionItems]);

  // Count per collection scoped to selected profile
  const groupCountByCollection = useMemo(() => {
    const profileGroupIds = new Set(profileGroups.map((g) => g.id));
    const counts = new Map<string, number>();
    for (const item of collectionItems) {
      if (!profileGroupIds.has(item.groupId)) continue;
      counts.set(item.collectionId, (counts.get(item.collectionId) ?? 0) + 1);
    }
    return counts;
  }, [collectionItems, profileGroups]);

  // Filtered groups
  const filteredGroups = useMemo(() => {
    const q = groupSearch.trim().toLowerCase();
    const activeColGroupIds =
      activeCollectionId === 'ALL'
        ? null
        : new Set(
            collectionItems
              .filter((ci) => ci.collectionId === activeCollectionId)
              .map((ci) => ci.groupId)
          );

    return profileGroups.filter((g) => {
      if (activeColGroupIds && !activeColGroupIds.has(g.id)) return false;
      if (approvalFilter === 'YES' && g.requiresApproval !== true) return false;
      if (approvalFilter === 'NO' && g.requiresApproval !== false) return false;
      if (approvalFilter === 'UNKNOWN' && g.requiresApproval !== null) return false;
      if (q) {
        const matchName = g.groupName.toLowerCase().includes(q);
        const matchUrl = g.groupUrl.toLowerCase().includes(q);
        const matchUid = (g.groupUid ?? '').toLowerCase().includes(q);
        if (!matchName && !matchUrl && !matchUid) return false;
      }
      return true;
    });
  }, [profileGroups, groupSearch, activeCollectionId, collectionItems, approvalFilter]);

  const handleAccountChange = (newAccountId: string) => {
    if (!requireAuth('Đăng nhập để chọn hoặc quản lý hồ sơ Facebook.')) return;
    setSelectedAccountId(newAccountId);
    if (IS_DESKTOP_APP && currentUser?.id) try { localStorage.setItem(`fbpostpro_last_profile_v1:${currentUser.id}`, newAccountId); } catch {}
    // Clear invalid Fanpage selections immediately when switching account
    setPageIdsByDraftId({});
  };

  const toggleDraftSelection = (postId: string, slotNumber?: number) => {
    if (!requireAuth('Đăng nhập để chọn bài viết đưa vào tác vụ đăng.')) return;
    const turningOn = !selectedDraftIds.includes(postId);
    setSelectedDraftIds((prev) =>
      prev.includes(postId) ? prev.filter((id) => id !== postId) : [...prev, postId]
    );
    if (turningOn && typeof slotNumber === 'number') {
      setActiveSlotNumber(slotNumber);
    }
  };

  const handleMediaFiles = async (fileList: FileList | null) => {
    if (!fileList || !activeDraft) return;
    if (!requireAuth('Đăng nhập để tải ảnh hoặc video đính kèm lên bài viết.')) return;
    const files = Array.from(fileList);
    const currentMedia = activeDraft.media;
    const remainingSlots = MAX_MEDIA_PER_POST - currentMedia.length;
    if (remainingSlots <= 0) {
      addToast('warning', `Tối đa ${MAX_MEDIA_PER_POST} tệp media mỗi bài viết.`);
      return;
    }

    const nextItems: MediaAttachment[] = [];
    for (const file of files.slice(0, remainingSlots)) {
      const check = validateMediaFileInput(file);
      if (!check.valid || !check.mediaType) {
        addToast('error', 'Tệp không hợp lệ', check.error);
        continue;
      }
      const mediaId = generateId();
      if (IS_DESKTOP_APP) {
        const desktop = getDesktopBridge();
        if (desktop) {
          try {
            setUploadProgress(50);
            const optimized = check.mediaType === 'IMAGE' ? await optimizeImageForUpload(file) : file;
            const bytes = new Uint8Array(await optimized.arrayBuffer());
            const saved = await desktop.saveMediaFile(mediaId, bytes, {
              mimeType: optimized.type || file.type,
              originalName: optimized.name || file.name,
            });
            await localMediaStorage
              .saveMediaBlob(mediaId, optimized, {
                mimeType: optimized.type || file.type,
                originalName: optimized.name || file.name,
              })
              .catch(() => {});
            nextItems.push({
              id: mediaId,
              originalName: optimized.name || file.name,
              mimeType: optimized.type || file.type,
              sizeBytes: optimized.size,
              mediaType: check.mediaType,
              status: 'READY',
              previewUrl: saved.fileUrl,
              sortOrder: currentMedia.length + nextItems.length,
            });
          } catch (error) {
            addToast('error', 'Lưu tệp thất bại', (error as Error).message);
          } finally {
            setUploadProgress(null);
          }
          continue;
        }
      }
      if (!IS_DEMO_MODE) {
        try {
          setUploadProgress(0);
          const optimized = check.mediaType === 'IMAGE' ? await optimizeImageForUpload(file) : file;
          const uploaded = await apiClient.upload(optimized, setUploadProgress);
          void localMediaStorage
            .saveMediaBlob(uploaded.id, optimized, {
              mimeType: optimized.type || uploaded.mimeType,
              originalName: optimized.name || uploaded.originalName,
            })
            .catch(() => {});
          if (currentUser?.id) {
            void cacheMediaInExtension(
              currentUser.id,
              uploaded.id,
              optimized,
              optimized.type || uploaded.mimeType
            );
          }
          nextItems.push({ ...uploaded, sortOrder: currentMedia.length + nextItems.length });
        }
        catch (error) { addToast('error', 'Tải tệp thất bại', (error as Error).message); }
        finally { setUploadProgress(null); }
        continue;
      }
      await demoMediaStorage.saveMediaBlob(mediaId, file, {
        mimeType: file.type,
        originalName: file.name,
      });
      nextItems.push({
        id: mediaId,
        originalName: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
        mediaType: check.mediaType,
        status: 'READY',
        // Never persist ephemeral blob: URLs in localStorage; MediaPreview resolves via IndexedDB by media.id
        previewUrl: null,
        sortOrder: currentMedia.length + nextItems.length,
      });
    }

    if (nextItems.length > 0) {
      await updateDraftSlot(activeSlotNumber, {
        media: [...currentMedia, ...nextItems],
      });
    }
  };

  const handleRemoveMedia = async (mediaId: string) => {
    if (!activeDraft) return;
    const nextMedia = activeDraft.media.filter((m) => m.id !== mediaId);
    // mockAppService checks isMediaReferenced() across all drafts, saved posts, and task snapshots
    // before deleting the underlying blob from demoMediaStorage.
    await updateDraftSlot(activeSlotNumber, { media: nextMedia });
  };

  const handleReorderMedia = async (index: number, direction: -1 | 1) => {
    if (!activeDraft) return;
    const nextIndex = index + direction;
    if (nextIndex < 0 || nextIndex >= activeDraft.media.length) return;
    const copy = [...activeDraft.media];
    const [moved] = copy.splice(index, 1);
    copy.splice(nextIndex, 0, moved);
    await updateDraftSlot(activeSlotNumber, { media: copy });
  };

  const handleSaveTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDraft) return;
    const res = await savePostTemplate({
      savedName: templateName,
      content: activeDraft.content,
      linkUrl: activeDraft.linkUrl,
      media: activeDraft.media,
    });
    if (!res.ok) {
      addToast('error', 'Không thể lưu bài viết mẫu', res.error);
      return;
    }
    addToast('success', 'Đã lưu bài viết mẫu', `"${res.data?.savedName}" đã được lưu vào thư viện.`);
    setTemplateName('');
    setSaveTemplateOpen(false);
  };

  const handleLoadSavedPost = async (saved: Post) => {
    const result = await updateDraftSlot(activeSlotNumber, {
      content: saved.content,
      linkUrl: saved.linkUrl,
      media: saved.media,
    });
    if (!result.ok) { addToast('error', 'Chưa tải được bài mẫu', result.error); return; }
    if (activeDraft && !selectedDraftIds.includes(activeDraft.id)) {
      setSelectedDraftIds((prev) => [...prev, activeDraft.id]);
    }
    addToast(
      'success',
      `Đã tải vào Bài nháp #${activeSlotNumber}`,
      `Khôi phục nội dung${saved.media.length > 0 ? ` và ${saved.media.length} tệp media` : ''}.`
    );
    setShowSavedDrawer(false);
  };

  const handleToggleGroup = (groupId: string) => {
    if (!requireAuth('Đăng nhập để chọn nhóm Facebook thực hiện đăng bài.')) return;
    if (!activeDraftId) return;
    setGroupIdsByDraftId((prev) => {
      const current = prev[activeDraftId] ?? [];
      const next = current.includes(groupId)
        ? current.filter((id) => id !== groupId)
        : [...current, groupId];
      return { ...prev, [activeDraftId]: next };
    });
  };

  const handleToggleAllVisibleGroups = () => {
    if (!activeDraftId) return;
    const visibleIds = filteredGroups.map((g) => g.id);
    const allSelected =
      visibleIds.length > 0 && visibleIds.every((id) => selectedGroupIds.includes(id));
    setGroupIdsByDraftId((prev) => {
      const current = prev[activeDraftId] ?? [];
      const next = allSelected
        ? current.filter((id) => !visibleIds.includes(id))
        : Array.from(new Set([...current, ...visibleIds]));
      return { ...prev, [activeDraftId]: next };
    });
  };

  const handleTogglePage = (pageId: string) => {
    if (!activeDraftId) return;
    setPageIdsByDraftId((prev) => {
      const current = prev[activeDraftId] ?? [];
      const next = current.includes(pageId)
        ? current.filter((id) => id !== pageId)
        : [...current, pageId];
      return { ...prev, [activeDraftId]: next };
    });
  };

  const handleCopyActiveDestinationsToSelectedDrafts = () => {
    if (!activeDraftId || selectedDraftIds.length <= 1) return;
    if (targetType === 'GROUP') {
      const source = groupIdsByDraftId[activeDraftId] ?? [];
      setGroupIdsByDraftId((prev) => {
        const next = { ...prev };
        for (const id of selectedDraftIds) {
          next[id] = [...source];
        }
        return next;
      });
      addToast(
        'info',
        'Đã sao chép danh sách nhóm đích',
        `Áp dụng ${source.length} nhóm từ Bài #${activeSlotNumber} cho ${selectedDraftIds.length} bài đang chọn.`
      );
    } else {
      const source = pageIdsByDraftId[activeDraftId] ?? [];
      setPageIdsByDraftId((prev) => {
        const next = { ...prev };
        for (const id of selectedDraftIds) {
          next[id] = [...source];
        }
        return next;
      });
      addToast(
        'info',
        'Đã sao chép Fanpage đích',
        `Áp dụng ${source.length} Fanpage từ Bài #${activeSlotNumber} cho ${selectedDraftIds.length} bài đang chọn.`
      );
    }
  };

  const handlePostDelayChange = (nextMinutes: number) => {
    const safe = Number.isFinite(nextMinutes)
      ? Math.max(1, Math.min(1440, Math.round(nextMinutes)))
      : 2;
    setPostDelayMinutes(safe);
    if (!IS_DEMO_MODE && !IS_DESKTOP_APP && currentUser?.id) {
      void setExtensionPostDelay(currentUser.id, safe).catch(() => {});
    }
  };

  const handleGroupsPerBatchChange = (nextCount: number) => {
    const safe = Number.isFinite(nextCount)
      ? Math.max(1, Math.min(10, Math.round(nextCount)))
      : 1;
    setGroupsPerBatch(safe);
    if (IS_DESKTOP_APP) {
      void setExtensionGroupsPerBatch(safe).catch(() => {});
    }
  };

  const handleAntiSpamChange = (nextEnabled: boolean) => {
    setAntiSpamEnabled(nextEnabled);
    try {
      window.localStorage.setItem('fb_post_pro_anti_spam_v1', nextEnabled ? 'true' : 'false');
    } catch {}
    if (!IS_DEMO_MODE && !IS_DESKTOP_APP && currentUser?.id) {
      void setExtensionAntiSpam(currentUser.id, nextEnabled).catch(() => {});
    }
  };

  const handleInsertSpintax = async () => {
    if (!activeDraft) return;
    const snippet = '{mẫu câu 1|mẫu câu 2}';
    const el = draftContentRef.current;
    const cur = activeDraft.content;
    const start = el && typeof el.selectionStart === 'number' ? el.selectionStart : cur.length;
    const end = el && typeof el.selectionEnd === 'number' ? el.selectionEnd : cur.length;
    const nextVal = `${cur.slice(0, start)}${snippet}${cur.slice(end)}`;
    if (!currentUser) {
      setGuestDraftContentBySlot((prev) => ({
        ...prev,
        [activeSlotNumber]: {
          content: nextVal,
          linkUrl: prev[activeSlotNumber]?.linkUrl ?? null,
        },
      }));
    } else {
      await updateDraftSlot(activeSlotNumber, { content: nextVal });
    }
    window.requestAnimationFrame(() => {
      if (!draftContentRef.current) return;
      draftContentRef.current.focus();
      draftContentRef.current.setSelectionRange(start + 1, start + 10);
    });
  };

  const handleQuickScanGroups = async () => {
    if (!requireAuth('Đăng nhập để quét danh sách nhóm Facebook qua Extension.')) return;
    if (IS_DEMO_MODE || !currentUser || scanningGroups) return;
    setScanningGroups(true);
    try {
      const data = await scanGroupsWithMeta(currentUser.id, selectedAccountId || null);
      const unique = [...new Map(data.groups.map((g) => [g.groupUrl.toLowerCase(), g])).values()];
      const resolvedAccount = data.profile
        ? accounts.find(
            (a) =>
              a.status !== 'DISCONNECTED' &&
              ((data.profile?.facebookUid && a.facebookUid === data.profile.facebookUid) ||
                (!data.profile?.facebookUid && a.displayName === data.profile?.displayName))
          )
        : undefined;
      const targetAccountId = resolvedAccount?.id ?? (selectedAccountId || null);
      const newRows = unique
        .filter((g) => !findDuplicateGroup(groups, g.groupUrl, g.groupUid, undefined, targetAccountId))
        .map((g) => ({
          groupName: g.groupName,
          groupUrl: g.groupUrl,
          groupUid: g.groupUid,
          avatarUrl: g.avatarUrl ?? null,
          memberCount: null,
          requiresApproval: null,
          notes: null,
          facebookAccountId: targetAccountId,
        }));

      let updatedAvatarCount = 0;
      const toRefresh = unique
        .map((g) => ({
          scanned: g,
          existing: findDuplicateGroup(groups, g.groupUrl, g.groupUid, undefined, targetAccountId),
        }))
        .filter(
          (pair): pair is { scanned: typeof unique[number]; existing: FacebookGroup } =>
            Boolean(
              pair.existing &&
                pair.scanned.avatarUrl &&
                pair.existing.avatarUrl !== pair.scanned.avatarUrl
            )
        );
      for (const { scanned, existing } of toRefresh.slice(0, 40)) {
        const up = await updateGroup(existing.id, {
          facebookAccountId: existing.facebookAccountId ?? targetAccountId,
          groupName: scanned.groupName || existing.groupName,
          groupUrl: existing.groupUrl,
          groupUid: scanned.groupUid ?? existing.groupUid,
          avatarUrl: scanned.avatarUrl ?? existing.avatarUrl,
          memberCount: existing.memberCount,
          requiresApproval: existing.requiresApproval,
          notes: existing.notes,
        });
        if (up.ok) updatedAvatarCount++;
      }

      if (newRows.length > 0) {
        const res = await importGroups(newRows);
        if (res.ok && res.data) {
          addToast(
            'success',
            `Đã đồng bộ thêm ${res.data.inserted.length} nhóm từ Facebook`,
            updatedAvatarCount > 0
              ? `Đã cập nhật thêm ảnh đại diện cho ${updatedAvatarCount} nhóm cũ.`
              : data.complete
              ? undefined
              : 'Facebook mới tải một phần nhóm; có thể cuộn trang Nhóm FB và bấm Quét tiếp.'
          );
        } else if (!res.ok) {
          addToast('error', 'Không lưu được nhóm vừa quét', res.error);
        }
      } else if (updatedAvatarCount > 0) {
        addToast(
          'success',
          `Đã cập nhật ảnh đại diện cho ${updatedAvatarCount} nhóm`,
          `Quét ${unique.length} nhóm đang hiển thị trên Facebook.`
        );
      } else {
        addToast(
          'info',
          `Đã quét ${unique.length} nhóm trên Facebook, không có nhóm mới`,
          'Nếu danh sách còn thiếu, hãy mở trang Nhóm FB và cuộn xuống cuối rồi bấm Quét tiếp.'
        );
      }
      await retryConnection().catch(() => {});
      const nextStatus = await getExtensionSyncStatus(currentUser.id);
      if (nextStatus) setSyncStatus(nextStatus);
    } catch (e) {
      addToast('error', 'Không quét được nhóm từ Facebook', e instanceof Error ? e.message : undefined);
    } finally {
      setScanningGroups(false);
    }
  };

  const handleExportCsv = () => {
    const targetGroups =
      selectedGroupIds.length > 0
        ? profileGroups.filter((g) => selectedGroupIds.includes(g.id))
        : filteredGroups;

    if (targetGroups.length === 0) {
      addToast('warning', 'Không có nhóm nào để xuất CSV.');
      return;
    }
    const csv = exportGroupsToCsv(targetGroups);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `danh-sach-nhom-facebook-${targetGroups.length}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    addToast(
      'success',
      'Đã xuất file CSV',
      selectedGroupIds.length > 0
        ? `Xuất ${targetGroups.length} nhóm đã chọn.`
        : `Xuất ${targetGroups.length} nhóm đang hiển thị.`
    );
  };

  const handleOpenPublishConfirmation = () => {
    if (!requireAuth('Đăng nhập để tạo tác vụ đăng bài hoặc lên lịch tự động.')) {
      return;
    }

    if (!usageSummary.isActive) {
      addToast(
        'error',
        'Gói dịch vụ chưa kích hoạt hoặc đã hết hạn',
        'Vui lòng gia hạn tại trang Gói dịch vụ trước khi tạo tác vụ.'
      );
      return;
    }

    if (!IS_DEMO_MODE && targetType === 'GROUP' && publishMode === 'NOW' && syncStatus?.safetyLock?.locked) {
      addToast(
        'error',
        'Đang bật khóa an toàn chống spam',
        `${syncStatus.safetyLock.message} Hãy kiểm tra Facebook và bấm "Tôi đã kiểm tra Facebook — Mở khóa chạy lại" ở khung cảnh báo phía trên trước khi đăng tiếp.`
      );
      return;
    }

    // Strictly respect user's draft checkboxes — never silently publish unselected drafts
    const chosenDrafts = draftPosts.filter((d) => selectedDraftIds.includes(d.id));
    if (chosenDrafts.length === 0) {
      addToast(
        'error',
        'Chưa chọn bài viết nào',
        'Hãy tích chọn ít nhất 1 khung bài nháp ở danh sách Bài 1..10.'
      );
      return;
    }

    for (const draft of chosenDrafts) {
      const check = validatePostForPublish(draft);
      if (!check.valid) {
        addToast('error', `Bài nháp #${draft.slotNumber} chưa hợp lệ`, check.error);
        return;
      }
    }

    // Validate schedule timestamp & concurrent SCHEDULED quota if SCHEDULE
    let scheduledIso: string | null = null;
    if (publishMode === 'SCHEDULE') {
      const converted = vietnamDatetimeLocalToIso(scheduleLocal);
      if (!converted || !isFutureTimestamp(converted)) {
        addToast(
          'error',
          'Thời gian lên lịch không hợp lệ',
          'Vui lòng chọn thời điểm nằm ở tương lai theo giờ Việt Nam (GMT+7).'
        );
        return;
      }
      if (usageSummary.scheduledTasksUsed >= usageSummary.scheduledTasksLimit) {
        addToast(
          'error',
          'Đã đạt giới hạn tác vụ đang chờ lịch',
          `Gói hiện tại cho phép tối đa ${usageSummary.scheduledTasksLimit} tác vụ ở trạng thái SCHEDULED cùng lúc.`
        );
        return;
      }
      scheduledIso = converted;
    }

    // Build pairs cleanly:
    // - Anti-spam ON: pool unique assigned destinations, shuffle both destinations & checked drafts,
    //   and rotate drafts round-robin so every destination gets 1 post with natural variation.
    // - Anti-spam OFF: exact explicit per-draft (post, destination) mapping.
    const pairs: PreviewPublishPair[] = [];
    if (targetType === 'GROUP') {
      const groupMap = new Map(profileGroups.map((g) => [g.id, g]));
      if (antiSpamEnabled) {
        const poolIds = [
          ...new Set(
            chosenDrafts.flatMap((post) =>
              (groupIdsByDraftId[post.id] ?? []).filter((id) => groupMap.has(id))
            )
          ),
        ];
        if (poolIds.length === 0) {
          addToast(
            'error',
            'Chưa chọn nhóm Facebook đích nào',
            'Hãy chọn ít nhất 1 nhóm Facebook ở danh sách bên phải cho bài viết.'
          );
          return;
        }
        const shuffledGroups = shuffleArray(poolIds);
        const rotatedDrafts = chosenDrafts.length > 1 ? shuffleArray(chosenDrafts) : chosenDrafts;
        shuffledGroups.forEach((gid, idx) => {
          const grp = groupMap.get(gid)!;
          const post = rotatedDrafts[idx % rotatedDrafts.length];
          pairs.push({
            pairKey: `${post.id}::${grp.id}`,
            post,
            destinationId: grp.id,
            destinationName: grp.groupName,
            destinationUrl: grp.groupUrl,
          });
        });
      } else {
        for (const post of chosenDrafts) {
          const assignedIds = (groupIdsByDraftId[post.id] ?? []).filter((id) => groupMap.has(id));
          if (assignedIds.length === 0) {
            addToast(
              'error',
              `Bài nháp #${post.slotNumber} chưa được gán nhóm đích`,
              `Hãy mở tab Bài ${post.slotNumber} và chọn ít nhất 1 nhóm Facebook ở cột bên phải.`
            );
            return;
          }
          for (const gid of assignedIds) {
            const grp = groupMap.get(gid)!;
            pairs.push({
              pairKey: `${post.id}::${grp.id}`,
              post,
              destinationId: grp.id,
              destinationName: grp.groupName,
              destinationUrl: grp.groupUrl,
            });
          }
        }
      }
    } else {
      if (
        !selectedAccount ||
        selectedAccount.connectionType !== 'META_OAUTH' ||
        selectedAccount.status !== 'CONNECTED'
      ) {
        addToast(
          'error',
          'Tài khoản chưa hỗ trợ đăng Fanpage',
          'Vui lòng chọn tài khoản đã kết nối Meta OAuth.'
        );
        return;
      }
      const publishablePageMap = new Map(
        accountPages.filter((p) => p.canPublish).map((p) => [p.id, p])
      );
      if (antiSpamEnabled) {
        const poolIds = [
          ...new Set(
            chosenDrafts.flatMap((post) =>
              (pageIdsByDraftId[post.id] ?? []).filter((id) => publishablePageMap.has(id))
            )
          ),
        ];
        if (poolIds.length === 0) {
          addToast(
            'error',
            'Chưa chọn Fanpage đích nào',
            'Hãy chọn ít nhất 1 Fanpage có quyền đăng.'
          );
          return;
        }
        const shuffledPages = shuffleArray(poolIds);
        const rotatedDrafts = chosenDrafts.length > 1 ? shuffleArray(chosenDrafts) : chosenDrafts;
        shuffledPages.forEach((pid, idx) => {
          const page = publishablePageMap.get(pid)!;
          const post = rotatedDrafts[idx % rotatedDrafts.length];
          pairs.push({
            pairKey: `${post.id}::${page.id}`,
            post,
            destinationId: page.id,
            destinationName: page.pageName,
            destinationUrl: page.pageUrl,
          });
        });
      } else {
        for (const post of chosenDrafts) {
          const assignedIds = (pageIdsByDraftId[post.id] ?? []).filter((id) =>
            publishablePageMap.has(id)
          );
          if (assignedIds.length === 0) {
            addToast(
              'error',
              `Bài nháp #${post.slotNumber} chưa được gán Fanpage đích`,
              `Hãy mở tab Bài ${post.slotNumber} và chọn ít nhất 1 Fanpage có quyền đăng.`
            );
            return;
          }
          for (const pid of assignedIds) {
            const page = publishablePageMap.get(pid)!;
            pairs.push({
              pairKey: `${post.id}::${page.id}`,
              post,
              destinationId: page.id,
              destinationName: page.pageName,
              destinationUrl: page.pageUrl,
            });
          }
        }
      }
    }

    setPendingPairs(pairs);
    setPendingScheduledIso(scheduledIso);
    setPendingIdempotencyKey(generateId());
    setConfirmModalOpen(true);
  };

  const handleConfirmCreateTask = async (finalPairs: PreviewPublishPair[]) => {
    const res = await createTask({
      facebookAccountId: selectedAccount?.id ?? null,
      targetType,
      executionMode: targetType === 'GROUP' ? 'MANUAL_GROUP' : 'META_PAGE_API',
      scheduledAt: pendingScheduledIso,
      idempotencyKey: pendingIdempotencyKey,
      antiSpam: antiSpamEnabled,
      pairs: finalPairs.map((p) => ({
        postId: p.post.id,
        groupId: targetType === 'GROUP' ? p.destinationId : null,
        pageId: targetType === 'PAGE' ? p.destinationId : null,
      })),
    });

    if (!res.ok) {
      addToast('error', 'Không thể tạo tác vụ',
        `${res.error}${res.code === 'NETWORK_ERROR' ? ' Kiểm tra Tổng quan trước khi thử lại; bấm lại trong hộp thoại sẽ dùng cùng mã để tránh tạo trùng.' : ''}`);
      return false;
    }

    setConfirmModalOpen(false);
    if (pendingScheduledIso) {
      addToast(
        'success',
        IS_DEMO_MODE ? 'Đã lên lịch tác vụ mô phỏng' : 'Đã lên lịch tác vụ đăng bài',
        `Đã lưu ${finalPairs.length} mục vào lịch chờ. Xem trong Tổng quan & Lịch.`
      );
      navigate('/dashboard');
      return true;
    }

    if (res.data) {
      setLiveTaskId(res.data.id);
      setDismissedTaskId(null);
    }
    addToast(
      'success',
      IS_DEMO_MODE ? 'Đã tạo lượt đăng mô phỏng' : 'Đã tạo lượt đăng ngay',
      `Đã lưu ${finalPairs.length} mục. Theo dõi, tạm dừng hoặc tiếp tục ngay tại đây.`
    );

    if (!IS_DEMO_MODE && targetType === 'GROUP' && autoStartExtension && res.data && currentUser) {
      const safeDelay = Math.max(1, Math.min(1440, Math.round(postDelayMinutes) || 2));
      const safeBatchSize = IS_DESKTOP_APP ? Math.max(1, Math.min(10, Math.round(groupsPerBatch) || 1)) : 1;
      const safeLoopDelay = Math.max(1, Math.min(1440, Math.round(loopDelayMinutes) || 10));
      void startExtensionTaskQueue(currentUser.id, res.data.id, safeDelay, {
        loopEnabled,
        loopDelayMinutes: safeLoopDelay,
        antiSpamEnabled,
        ...(IS_DESKTOP_APP ? { groupsPerBatch: safeBatchSize } : {}),
      })
        .then(async () => {
          addToast(
            'success',
            safeBatchSize > 1
              ? `Đã bắt đầu đăng cụm ${safeBatchSize} nhóm cùng lúc`
              : loopEnabled
              ? 'Extension đã bắt đầu đăng lặp tuần tự'
              : 'Extension đã bắt đầu đăng tuần tự',
            safeBatchSize > 1
              ? `Mở ${safeBatchSize} nhóm/đợt, xong cụm nghỉ ${safeDelay} phút rồi sang cụm tiếp theo.`
              : loopEnabled
              ? `Giãn cách ${safeDelay} phút/nhóm · Tự lặp vòng mới sau ${safeLoopDelay} phút nghỉ.`
              : `Khoảng cách giữa các nhóm: ${safeDelay} phút.`
          );
          const nextStatus = await getExtensionSyncStatus(currentUser.id).catch(() => null);
          if (nextStatus) setSyncStatus(nextStatus);
        })
        .catch((error) => addToast('warning', 'Tác vụ đã lưu nhưng extension chưa chạy',
          `${(error as Error).message} Bấm "Tiếp tục đăng" bên dưới hoặc mở popup extension khi kết nối ổn định.`));
    }
    return true;
  };

  const liveQueueState = syncStatus?.queue ?? null;
  const parallelTasks = (liveQueueState?.parallelTaskIds ?? []).map(id => tasks.find(task => task.id === id)).filter((task): task is PublishingTask => Boolean(task));
  const parallelItems = parallelTasks.flatMap(task => task.items);
  const parallelRemaining = parallelItems.filter(item => ['PENDING', 'WAITING_CONFIRMATION', 'PROCESSING'].includes(item.status)).length;
  const handleParallelControl = async () => {
    const desktop = getDesktopBridge();
    if (!desktop || taskActionBusy) return;
    setTaskActionBusy(true);
    try {
      if (liveQueueState?.active) await desktop.stopQueue();
      else {
        for (const task of parallelTasks.filter(task => task.status === 'PAUSED')) {
          const result = await resumeTask(task.id);
          if (!result.ok) throw Error(result.error);
        }
        const pending = parallelTasks.filter(task => task.status !== 'CANCELLED' && task.items.some(item => ['PENDING', 'WAITING_CONFIRMATION'].includes(item.status)));
        const next = pending.find(task => task.id === liveQueueState?.taskId) ?? pending[0];
        if (!next) throw Error('Không còn nhóm đang chờ trong lượt đăng song song.');
        await desktop.startQueue(next.id, { parallelTaskIds: liveQueueState?.parallelTaskIds, minutes: multiDelayMinutes, loopEnabled: multiLoopEnabled, loopDelayMinutes: multiLoopDelayMinutes });
      }
      setSyncStatus(await desktop.getRunnerStatus());
    } catch (error) { addToast('warning', 'Chưa thay đổi được lượt đăng song song', (error as Error).message); }
    finally { setTaskActionBusy(false); }
  };
  const queueCountdownSec =
    liveQueueState?.active && liveQueueState.nextDueAt && liveQueueState.nextDueAt > nowMs
      ? Math.ceil((liveQueueState.nextDueAt - nowMs) / 1000)
      : null;
  const queueCountdownText =
    queueCountdownSec !== null
      ? `${String(Math.floor(queueCountdownSec / 60)).padStart(2, '0')}:${String(
          queueCountdownSec % 60
        ).padStart(2, '0')}`
      : null;

  const liveImmediateTask: PublishingTask | null = useMemo(() => {
    if (liveQueueState?.active && liveQueueState.parallelTaskIds?.length) {
      const processing = tasks.find(task => task.id === liveQueueState.taskId);
      if (processing) return processing;
    }
    const queueFocusedId = liveQueueState?.active
      ? liveQueueState.taskId ?? liveQueueState.sourceTaskId
      : null;
    if (liveTaskId && liveTaskId !== dismissedTaskId) {
      const explicit = tasks.find((t) => t.id === liveTaskId);
      if (explicit) return explicit;
    }
    if (queueFocusedId && queueFocusedId !== dismissedTaskId) {
      const fromQueue = tasks.find((t) => t.id === queueFocusedId);
      if (fromQueue) return fromQueue;
    }
    return (
      tasks.find(
        (t) =>
          !t.scheduledAt &&
          t.id !== dismissedTaskId &&
          ['RUNNING', 'QUEUED', 'WAITING_CONFIRMATION', 'PAUSED'].includes(t.status)
      ) ?? null
    );
  }, [tasks, liveTaskId, dismissedTaskId, liveQueueState?.active, liveQueueState?.taskId, liveQueueState?.sourceTaskId, liveQueueState?.parallelTaskIds]);

  const liveTaskProgress = useMemo(
    () => (liveImmediateTask ? getTaskProgress(liveImmediateTask.items) : null),
    [liveImmediateTask]
  );

  const liveTaskHasQueueWork = useMemo(
    () =>
      Boolean(
        liveImmediateTask?.items.some((item) =>
          ['PENDING', 'WAITING_CONFIRMATION'].includes(item.status)
        )
      ),
    [liveImmediateTask]
  );

  const liveTaskIsProcessing = useMemo(
    () => Boolean(liveImmediateTask?.items.some((item) => item.status === 'PROCESSING')),
    [liveImmediateTask]
  );

  const handlePauseLiveTask = async (task: PublishingTask) => {
    if (taskActionBusy) return;
    setTaskActionBusy(true);
    try {
      if (!IS_DEMO_MODE && currentUser && task.executionMode === 'MANUAL_GROUP') {
        await stopExtensionTaskQueue(currentUser.id).catch(() => {});
        const nextStatus = await getExtensionSyncStatus(currentUser.id).catch(() => null);
        if (nextStatus) setSyncStatus(nextStatus);
      }
      if (canPauseTask(task)) {
        const res = await pauseTask(task.id);
        if (!res.ok) {
          addToast('error', 'Không thể tạm dừng lượt đăng', res.error);
          return;
        }
      }
      addToast(
        'info',
        'Đã dừng lượt đăng ngay & tắt lặp',
        'Extension đã dừng. Bấm "Tiếp tục đăng" khi muốn chạy tiếp.'
      );
    } finally {
      setTaskActionBusy(false);
    }
  };

  const handleToggleLiveLoop = async (task: PublishingTask, nextEnabled: boolean) => {
    if (IS_DEMO_MODE || !currentUser || taskActionBusy) return;
    setTaskActionBusy(true);
    try {
      const safeLoopDelay = Math.max(1, Math.min(1440, Math.round(loopDelayMinutes) || 10));
      setLoopEnabled(nextEnabled);
      setLoopDelayMinutes(safeLoopDelay);
      await setExtensionLoopConfig(currentUser.id, nextEnabled, safeLoopDelay, task.id);
      const nextStatus = await getExtensionSyncStatus(currentUser.id).catch(() => null);
      if (nextStatus) setSyncStatus(nextStatus);
      addToast(
        'info',
        nextEnabled ? 'Đã bật lặp lại sau khi hết lượt' : 'Đã tắt lặp sau khi hết lượt',
        nextEnabled
          ? `Khi xong lượt này, extension nghỉ ${safeLoopDelay} phút rồi tự đăng lại từ đầu.`
          : 'Lượt hiện tại sẽ chạy nốt rồi dừng hẳn.'
      );
    } catch (error) {
      addToast('error', 'Không cập nhật được chế độ lặp', (error as Error).message);
    } finally {
      setTaskActionBusy(false);
    }
  };

  const handleStopWaitingLoop = async () => {
    if (IS_DEMO_MODE || !currentUser || taskActionBusy) return;
    setTaskActionBusy(true);
    try {
      await stopExtensionTaskQueue(currentUser.id);
      if (!IS_DESKTOP_APP) setLoopEnabled(false);
      const nextStatus = await getExtensionSyncStatus(currentUser.id).catch(() => null);
      if (nextStatus) setSyncStatus(nextStatus);
      addToast('info', 'Đã dừng hàng đợi đăng bài', 'Cấu hình hồ sơ vẫn được giữ để bạn chạy lại khi cần.');
    } catch (error) {
      addToast('error', 'Không thể dừng chế độ lặp', (error as Error).message);
    } finally {
      setTaskActionBusy(false);
    }
  };

  const handleClearSafetyLock = async () => {
    if (IS_DEMO_MODE || !currentUser || taskActionBusy) return;
    setTaskActionBusy(true);
    try {
      await clearExtensionSafetyLock(currentUser.id);
      const nextStatus = await getExtensionSyncStatus(currentUser.id).catch(() => null);
      if (nextStatus) setSyncStatus(nextStatus);
      addToast(
        'info',
        'Đã mở khóa an toàn',
        'Bạn có thể bấm "Tiếp tục đăng" hoặc tạo lượt đăng mới khi Facebook đã ổn định.'
      );
    } catch (error) {
      addToast('error', 'Không mở khóa được extension', (error as Error).message);
    } finally {
      setTaskActionBusy(false);
    }
  };

  const handleResumeLiveTask = async (task: PublishingTask) => {
    if (taskActionBusy) return;
    if (!IS_DEMO_MODE && task.executionMode === 'MANUAL_GROUP' && syncStatus?.safetyLock?.locked) {
      addToast(
        'error',
        'Không thể tiếp tục khi đang khóa chống spam',
        `${syncStatus.safetyLock.message} Hãy kiểm tra nick Facebook rồi bấm nút Mở khóa an toàn trước.`
      );
      return;
    }
    setTaskActionBusy(true);
    try {
      if (canResumeTask(task)) {
        const res = await resumeTask(task.id);
        if (!res.ok) {
          addToast('error', 'Không thể tiếp tục lượt đăng', res.error);
          return;
        }
      }
      if (!IS_DEMO_MODE && currentUser && task.executionMode === 'MANUAL_GROUP') {
        const safeDelay = Math.max(1, Math.min(1440, Math.round(postDelayMinutes) || 2));
        const safeBatchSize = IS_DESKTOP_APP ? Math.max(1, Math.min(10, Math.round(groupsPerBatch) || 1)) : 1;
        const safeLoopDelay = Math.max(1, Math.min(1440, Math.round(loopDelayMinutes) || 10));
        await setExtensionPostDelay(currentUser.id, safeDelay).catch(() => {});
        await setExtensionAntiSpam(currentUser.id, antiSpamEnabled).catch(() => {});
        try {
          await startExtensionTaskQueue(currentUser.id, task.id, safeDelay, {
            loopEnabled,
            loopDelayMinutes: safeLoopDelay,
            antiSpamEnabled,
            ...(IS_DESKTOP_APP ? { groupsPerBatch: safeBatchSize } : {}),
          });
          const nextStatus = await getExtensionSyncStatus(currentUser.id).catch(() => null);
          if (nextStatus) setSyncStatus(nextStatus);
          addToast(
            'success',
            safeBatchSize > 1 ? `Đã tiếp tục đăng cụm ${safeBatchSize} nhóm` : loopEnabled ? 'Đã tiếp tục đăng lặp tuần tự' : 'Đã tiếp tục đăng tuần tự',
            safeBatchSize > 1
              ? `Đang chạy ${safeBatchSize} nhóm/đợt, xong cụm nghỉ ${safeDelay} phút.`
              : loopEnabled
              ? `Extension đang xử lý (${safeDelay} phút/nhóm) và sẽ tự lặp sau ${safeLoopDelay} phút.`
              : `Extension đang xử lý các nhóm còn lại (giãn cách ${safeDelay} phút).`
          );
        } catch (error) {
          addToast(
            'warning',
            'Hàng chờ đã mở lại nhưng extension chưa chạy',
            `${(error as Error).message} Bấm "Tiếp tục đăng" hoặc mở popup extension khi sẵn sàng.`
          );
        }
      } else {
        addToast('success', 'Đã tiếp tục lượt đăng');
      }
    } finally {
      setTaskActionBusy(false);
    }
  };

  const handleRetryFailedLiveTask = async (task: PublishingTask) => {
    if (taskActionBusy) return;
    setTaskActionBusy(true);
    try {
      const res = await retryFailedItems(task.id);
      if (!res.ok) {
        addToast('error', 'Không thể thử lại các mục lỗi', res.error);
        return;
      }
      if (!IS_DEMO_MODE && currentUser && task.executionMode === 'MANUAL_GROUP') {
        const safeDelay = Math.max(1, Math.min(1440, Math.round(postDelayMinutes) || 2));
        const safeBatchSize = IS_DESKTOP_APP ? Math.max(1, Math.min(10, Math.round(groupsPerBatch) || 1)) : 1;
        const safeLoopDelay = Math.max(1, Math.min(1440, Math.round(loopDelayMinutes) || 10));
        await setExtensionPostDelay(currentUser.id, safeDelay).catch(() => {});
        await setExtensionAntiSpam(currentUser.id, antiSpamEnabled).catch(() => {});
        try {
          await startExtensionTaskQueue(currentUser.id, task.id, safeDelay, {
            loopEnabled,
            loopDelayMinutes: safeLoopDelay,
            antiSpamEnabled,
            ...(IS_DESKTOP_APP ? { groupsPerBatch: safeBatchSize } : {}),
          });
          const nextStatus = await getExtensionSyncStatus(currentUser.id).catch(() => null);
          if (nextStatus) setSyncStatus(nextStatus);
          addToast('success', 'Đã đưa các mục lỗi vào hàng chờ và chạy lại');
        } catch (error) {
          addToast(
            'warning',
            'Đã đưa các mục lỗi vào hàng chờ thử lại',
            `${(error as Error).message} Bấm "Tiếp tục đăng" khi extension sẵn sàng.`
          );
        }
      } else {
        addToast('success', 'Đã đưa các mục thất bại vào hàng chờ thử lại');
      }
    } finally {
      setTaskActionBusy(false);
    }
  };

  const handleConfirmCancelLiveTask = async () => {
    if (!liveImmediateTask || taskActionBusy) return;
    setTaskActionBusy(true);
    try {
      if (!IS_DEMO_MODE && currentUser && liveImmediateTask.executionMode === 'MANUAL_GROUP') {
        await stopExtensionTaskQueue(currentUser.id).catch(() => {});
      }
      const res = await cancelTask(liveImmediateTask.id);
      if (!res.ok) {
        addToast('error', 'Không thể hủy lượt đăng', res.error);
        return;
      }
      addToast('info', 'Đã hủy lượt đăng');
      setCancellingLiveTaskOpen(false);
    } finally {
      setTaskActionBusy(false);
    }
  };

  // Accurate exact pair count across checked drafts
  const totalAssignedPairsCount = useMemo(() => {
    const validGroupIds = new Set(profileGroups.map((g) => g.id));
    const validPageIds = new Set(accountPages.filter((p) => p.canPublish).map((p) => p.id));
    if (antiSpamEnabled) {
      const uniqueIds = new Set<string>();
      for (const draft of draftPosts) {
        if (!selectedDraftIds.includes(draft.id)) continue;
        const list = targetType === 'GROUP' ? groupIdsByDraftId[draft.id] ?? [] : pageIdsByDraftId[draft.id] ?? [];
        const validSet = targetType === 'GROUP' ? validGroupIds : validPageIds;
        for (const id of list) {
          if (validSet.has(id)) uniqueIds.add(id);
        }
      }
      return uniqueIds.size;
    }
    let count = 0;
    for (const draft of draftPosts) {
      if (!selectedDraftIds.includes(draft.id)) continue;
      if (targetType === 'GROUP') {
        count += (groupIdsByDraftId[draft.id] ?? []).filter((id) => validGroupIds.has(id)).length;
      } else {
        count += (pageIdsByDraftId[draft.id] ?? []).filter((id) => validPageIds.has(id)).length;
      }
    }
    return count;
  }, [antiSpamEnabled, draftPosts, selectedDraftIds, targetType, groupIdsByDraftId, pageIdsByDraftId, profileGroups, accountPages]);

  const allVisibleGroupsSelected =
    filteredGroups.length > 0 && filteredGroups.every((g) => selectedGroupIds.includes(g.id));

  return (
    <>
    {uploadProgress !== null && <div role="status" className="fixed bottom-4 right-4 z-[100] rounded-lg bg-slate-900 px-4 py-2 text-xs text-white">Đang tải tệp: {uploadProgress}%</div>}
    <div className="space-y-4">
      {IS_DESKTOP_APP && parallelTasks.length > 0 && <section className="border border-blue-200 bg-blue-50 rounded-xl p-4 space-y-3" aria-label="Tiến trình đăng song song">
        <div className="flex flex-wrap justify-between items-center gap-3">
          <div><p className="font-bold text-sm text-blue-950">Đăng nhiều TK · Tối đa 2 tài khoản cùng lúc · Vòng {liveQueueState?.loopRound ?? 1}</p>
            <p className="text-xs mt-1 text-blue-800">Đã xử lý {parallelItems.length - parallelRemaining}/{parallelItems.length} nhóm · {liveQueueState?.waitingNextRound ? 'Tất cả hồ sơ đã xong · Đang nghỉ chung, chờ vòng tiếp theo' : liveQueueState?.active ? 'Đang chạy' : parallelItems.some(item => item.status === 'PROCESSING') ? 'Đang dừng…' : parallelRemaining ? 'Đã dừng' : 'Đã kết thúc'}</p></div>
          <button type="button" disabled={taskActionBusy || (!liveQueueState?.active && (!parallelRemaining || parallelItems.some(item => item.status === 'PROCESSING')))} onClick={() => void handleParallelControl()} className="px-3 py-2 rounded-lg bg-white border border-blue-200 text-sm font-semibold disabled:opacity-40">{liveQueueState?.active ? 'Dừng cả hai tài khoản' : 'Tiếp tục đăng song song'}</button>
        </div>
        <div className="grid sm:grid-cols-2 gap-2">{parallelTasks.map(task => {
          const processing = task.items.find(item => item.status === 'PROCESSING');
          const remaining = task.items.filter(item => ['PENDING', 'WAITING_CONFIRMATION', 'PROCESSING'].includes(item.status)).length;
          return <div key={task.id} className="rounded-lg bg-white p-3 text-xs"><p className="font-semibold">{accounts.find(account => account.id === task.facebookAccountId)?.displayName ?? 'Hồ sơ đã xóa'}</p><p className="mt-1 text-slate-600">{processing ? `Đang đăng: ${processing.destinationNameSnapshot}` : remaining ? `Còn ${remaining} nhóm · ${liveQueueState?.active ? 'Chờ lượt / giãn cách' : 'Đã dừng'}` : liveQueueState?.active ? 'Đã xong vòng này · Chờ các hồ sơ còn lại / chờ vòng mới' : 'Đã xử lý hết nhóm'}</p></div>;
        })}</div>
      </section>}
      {/* Guest Welcome Strip (Main screen showcase; login modal opens when using tools) */}
      {!currentUser && (
        <div className="rounded-xl bg-white border border-slate-200 px-4 py-3 flex flex-wrap items-center justify-between gap-3 shadow-2xs">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-[20px]">auto_awesome</span>
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold text-slate-900">
                Công cụ soạn bài &amp; đăng tự động lên Nhóm Facebook, Fanpage
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Bạn có thể xem giao diện và soạn thử nội dung ngay. Bấm tính năng bất kỳ hoặc Đăng nhập để bắt đầu sử dụng.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => openAuthModal({ mode: 'login' })}
              className="h-8.5 px-3.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-xs"
            >
              <span className="material-symbols-outlined text-[16px]">login</span>
              Đăng nhập để sử dụng
            </button>
          </div>
        </div>
      )}

      {/* Loading Workspace Indicator */}
      {currentUser && !workspaceLoaded && (
        <div className="p-3.5 rounded-xl bg-blue-50 border border-blue-200 text-xs text-blue-900 flex items-center gap-2.5">
          <span className="material-symbols-outlined text-blue-600 text-[18px] shrink-0">sync</span>
          <span>Đang tải hồ sơ Facebook, danh sách nhóm và các bài nháp từ máy chủ...</span>
        </div>
      )}

      {/* Expired / Inactive Subscription Guard Banner */}
      {currentUser && workspaceLoaded && !usageSummary.isActive && (
        <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <span className="material-symbols-outlined text-rose-600 text-[20px] mt-0.5">
              gpp_maybe
            </span>
            <div>
              <p className="text-sm font-bold text-rose-900">
                Gói dịch vụ của bạn đã hết hạn hoặc chưa kích hoạt
              </p>
              <p className="text-xs text-rose-700 mt-0.5">
                Bạn vẫn có thể soạn bài nháp và quản lý danh sách nhóm, nhưng cần gia hạn gói để tạo
                tác vụ đăng bài mới.
              </p>
            </div>
          </div>
          <Link
            to="/pricing"
            className="h-9 px-4 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
          >
            Xem gói dịch vụ
            <span className="material-symbols-outlined text-[16px]">arrow_forward</span>
          </Link>
        </div>
      )}

      {/* Emergency Spam / Restriction Safety Lock Alert */}
      {!IS_DEMO_MODE && syncStatus?.safetyLock?.locked && (
        <div
          role="alert"
          className="p-4 rounded-xl bg-rose-50 border-2 border-rose-400 shadow-xs flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            <span className="material-symbols-outlined text-rose-600 text-[22px] mt-0.5 shrink-0">
              gpp_bad
            </span>
            <div className="min-w-0">
              <p className="text-sm font-bold text-rose-900">
                ĐÃ DỪNG KHẨN CẤP: Facebook cảnh báo spam / hạn chế đăng bài
              </p>
              <p className="text-xs text-rose-800 mt-0.5 break-words">
                {syncStatus.safetyLock.message}
              </p>
              <p className="text-[11px] text-rose-700 mt-1">
                Toàn bộ hàng chờ, chế độ lặp và các tác vụ đang chạy đã tự động tạm dừng để tránh khóa tài khoản lâu dài. Hãy mở tab Facebook kiểm tra tình trạng nick trước khi mở khóa.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={taskActionBusy}
            onClick={() => void handleClearSafetyLock()}
            className="h-9 px-4 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5 shrink-0 shadow-xs"
          >
            <span className="material-symbols-outlined text-[16px]">lock_open</span>
            Tôi đã kiểm tra Facebook — Mở khóa chạy lại
          </button>
        </div>
      )}

      {/* Top Composer Bar */}
      <div inert={parallelStartBusy} className="bg-white rounded-xl border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <label htmlFor="account-select" className="block text-[11px] font-semibold text-slate-500 mb-1">
              Hồ sơ Facebook thực hiện
            </label>
            <div className="flex items-center gap-2">
              {selectedAccount && (
                <AvatarImage
                  src={selectedAccount.avatarUrl}
                  alt={selectedAccount.displayName}
                  className="w-9 h-9 rounded-lg object-cover border border-slate-200 shrink-0"
                  fallback={
                    <div className="w-9 h-9 rounded-lg bg-blue-50 text-blue-700 font-bold text-xs flex items-center justify-center border border-slate-200 shrink-0">
                      {selectedAccount.displayName.slice(0, 2).toUpperCase()}
                    </div>
                  }
                />
              )}
              <select
                id="account-select"
                value={selectedAccountId}
                onChange={(e) => handleAccountChange(e.target.value)}
                className="h-9 min-w-[230px] px-3 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/25"
              >
                {accounts.length === 0 && <option value="">Chưa có hồ sơ Facebook nào</option>}
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.displayName} ({acc.connectionType === 'META_OAUTH' ? 'Meta OAuth' : 'Thủ công'} — {acc.status})
                  </option>
                ))}
              </select>
              {IS_DESKTOP_APP && targetType === 'GROUP' && <button type="button" onClick={() => {
                if (requireAuth()) setMultiPanelOpen(previous => !previous);
              }} className="h-9 px-3 rounded-lg bg-blue-50 border border-blue-200 text-blue-700 text-xs font-semibold disabled:opacity-40">Đăng nhiều TK</button>}
            </div>
          </div>

          <div>
            <span className="block text-[11px] font-semibold text-slate-500 mb-1">
              Đích đăng bài
            </span>
            <div className="inline-flex rounded-lg border border-slate-200 p-0.5 bg-slate-50">
              <button
                type="button"
                onClick={() => setTargetType('GROUP')}
                className={`h-8 px-3 rounded-md text-xs font-semibold transition-colors ${
                  targetType === 'GROUP'
                    ? 'bg-white text-blue-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Nhóm Facebook ({profileGroups.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  if (requireAuth('Đăng nhập để kết nối và chọn Fanpage.')) {
                    setTargetType('PAGE');
                  }
                }}
                className={`h-8 px-3 rounded-md text-xs font-semibold transition-colors ${
                  targetType === 'PAGE'
                    ? 'bg-white text-blue-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Fanpage ({accountPages.length})
              </button>
            </div>
          </div>
        </div>

        {/* Publish Mode & Submit CTA */}
        <div className="flex flex-wrap items-end gap-2.5">
          <div>
            <span className="block text-[11px] font-semibold text-slate-500 mb-1">
              Thời điểm đăng
            </span>
            <div className="inline-flex rounded-lg border border-slate-200 p-0.5 bg-slate-50">
              <button
                type="button"
                onClick={() => setPublishMode('NOW')}
                className={`h-8 px-3 rounded-md text-xs font-semibold ${
                  publishMode === 'NOW'
                    ? 'bg-white text-blue-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Đăng ngay
              </button>
              <button
                type="button"
                onClick={() => setPublishMode('SCHEDULE')}
                className={`h-8 px-3 rounded-md text-xs font-semibold ${
                  publishMode === 'SCHEDULE'
                    ? 'bg-white text-blue-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Lên lịch (GMT+7)
              </button>
            </div>
          </div>

          {!IS_DEMO_MODE && targetType === 'GROUP' && publishMode === 'NOW' && (
            <>
              <div>
                <label htmlFor="post-delay-input" className="block text-[11px] font-semibold text-slate-500 mb-1">
                  {IS_DESKTOP_APP && groupsPerBatch > 1 ? 'Nghỉ giữa 2 cụm (phút)' : 'Giãn cách (phút)'}
                </label>
                <input
                  id="post-delay-input"
                  type="number"
                  min={1}
                  max={1440}
                  value={postDelayMinutes}
                  onChange={(e) => {
                    const val = Number.parseInt(e.target.value, 10);
                    handlePostDelayChange(Number.isFinite(val) ? val : 1);
                  }}
                  className="w-20 h-9 px-2.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/25"
                />
              </div>

              {IS_DESKTOP_APP && (
                <div>
                  <label htmlFor="groups-per-batch-input" className="block text-[11px] font-semibold text-slate-500 mb-1">
                    Cùng lúc (1–10 nhóm)
                  </label>
                  <div className="inline-flex items-center gap-1">
                    <input
                      id="groups-per-batch-input"
                      type="number"
                      min={1}
                      max={10}
                      value={groupsPerBatch}
                      onChange={(e) => {
                        const val = Number.parseInt(e.target.value, 10);
                        handleGroupsPerBatchChange(Number.isFinite(val) ? val : 1);
                      }}
                      title="Số tab nhóm mở đăng cùng lúc cho 1 hồ sơ (tối đa 10 nhóm/đợt)"
                      className="w-16 h-9 px-2.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/25"
                    />
                    <button
                      type="button"
                      onClick={() => handleGroupsPerBatchChange(groupsPerBatch === 10 ? 1 : 10)}
                      title="Bấm nhanh để chuyển giữa 10 nhóm/đợt và 1 nhóm/lượt"
                      className={`h-9 px-2 rounded-lg border text-[11px] font-semibold transition-colors ${
                        groupsPerBatch === 10
                          ? 'border-blue-300 bg-blue-50 text-blue-700'
                          : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      10 nhóm
                    </button>
                  </div>
                </div>
              )}

              <div>
                <span className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Lặp liên tục
                </span>
                <label className="h-9 px-3 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100/70 inline-flex items-center gap-1.5 cursor-pointer select-none text-xs font-semibold text-slate-700">
                  <input
                    type="checkbox"
                    checked={loopEnabled}
                    onChange={(e) => setLoopEnabled(e.target.checked)}
                    className="w-3.5 h-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                  />
                  <span>Hết lượt quay lại</span>
                </label>
              </div>

              {loopEnabled && (
                <div>
                  <label htmlFor="loop-delay-input" className="block text-[11px] font-semibold text-slate-500 mb-1">
                    Nghỉ vòng (phút)
                  </label>
                  <input
                    id="loop-delay-input"
                    type="number"
                    min={1}
                    max={1440}
                    value={loopDelayMinutes}
                    onChange={(e) => {
                      const val = Number.parseInt(e.target.value, 10);
                      setLoopDelayMinutes(Number.isFinite(val) ? Math.max(1, Math.min(1440, val)) : 1);
                    }}
                    className="w-20 h-9 px-2.5 rounded-lg border border-blue-200 bg-blue-50/40 text-xs font-semibold text-blue-900 focus:outline-none focus:ring-2 focus:ring-blue-500/25"
                  />
                </div>
              )}
              <div>
                <span className="block text-[11px] font-semibold text-slate-500 mb-1">
                  An toàn tài khoản
                </span>
                <button
                  type="button"
                  onClick={() => handleAntiSpamChange(!antiSpamEnabled)}
                  title="Tự xoay vòng các bài đã chọn, xáo trộn thứ tự nhóm & ảnh, đổi mã hash ảnh mỗi lượt đăng và thêm độ trễ ngẫu nhiên"
                  className={`h-9 px-3 rounded-lg border inline-flex items-center gap-1.5 text-xs font-semibold transition-colors ${
                    antiSpamEnabled
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100/80'
                      : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  <span className="material-symbols-outlined text-[16px]">
                    {antiSpamEnabled ? 'verified_user' : 'shield'}
                  </span>
                  <span>Chống spam {antiSpamEnabled ? '(Bật)' : '(Tắt)'}</span>
                </button>
              </div>
            </>
          )}

          {publishMode === 'SCHEDULE' && (
            <div>
              <label htmlFor="schedule-input" className="block text-[11px] font-semibold text-slate-500 mb-1">
                Ngày giờ (GMT+7) · Lịch chờ: {usageSummary.scheduledTasksUsed}/{usageSummary.scheduledTasksLimit}
              </label>
              <input
                id="schedule-input"
                type="datetime-local"
                value={scheduleLocal}
                onChange={(e) => setScheduleLocal(e.target.value)}
                className="h-9 px-2.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/25"
              />
            </div>
          )}

          <button
            type="button"
            disabled={Boolean(currentUser && (!workspaceLoaded || !usageSummary.isActive))}
            onClick={handleOpenPublishConfirmation}
            className="h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-xs"
          >
            <span className="material-symbols-outlined text-[17px]">
              {!currentUser ? 'login' : publishMode === 'SCHEDULE' ? 'schedule_send' : 'send'}
            </span>
            {!currentUser
              ? publishMode === 'SCHEDULE'
                ? 'Đăng nhập để lên lịch'
                : 'Đăng nhập để đăng bài'
              : !workspaceLoaded
              ? 'Đang tải dữ liệu...'
              : publishMode === 'SCHEDULE'
              ? 'Lên lịch tác vụ'
              : 'Tạo tác vụ đăng'}
            {totalAssignedPairsCount > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-blue-500 text-[10px]">
                {totalAssignedPairsCount} mục
              </span>
            )}
          </button>
        </div>
        {!IS_DEMO_MODE && targetType === 'GROUP' && publishMode === 'NOW' && (postDelayMinutes < 4 || groupsPerBatch > 3 || (loopEnabled && loopDelayMinutes < 60)) && (
          <div className="w-full mt-1 px-3 py-1.5 rounded-lg bg-amber-50 border border-amber-200/80 text-[11px] text-amber-800 flex items-center gap-1.5">
            <span className="material-symbols-outlined text-[15px] text-amber-600 shrink-0">warning</span>
            <span>
              {groupsPerBatch > 1 ? (
                <>
                  Đang bật đăng <strong>{groupsPerBatch} nhóm cùng lúc/cụm</strong>. Khuyến nghị bật <strong>Chống spam</strong>, chọn nhiều bài biến thể và đặt nghỉ giữa các cụm <strong>≥ 5 phút</strong> để giảm nguy cơ Facebook khóa đăng nhóm.
                </>
              ) : (
                <>
                  Khuyến nghị đặt <strong>Giãn cách ≥ 5 phút</strong> và <strong>Nghỉ vòng ≥ 120 phút</strong> (kèm bật <strong>Chống spam</strong> &amp; chọn 2–3 bài biến thể) để hạn chế Facebook khóa đăng nhóm.
                </>
              )}
            </span>
          </div>
        )}
      </div>

      {/* Live Immediate Publish Control Card */}
      {liveImmediateTask && liveTaskProgress && (
        <section
          aria-label="Điều khiển lượt đăng ngay"
          className="bg-white rounded-xl border border-blue-200/90 shadow-xs p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${TASK_STATUS_META[liveImmediateTask.status].dotClass}`}
                />
                <h2 className="text-xs font-bold text-slate-900">Lượt đăng ngay hiện tại</h2>
                <span
                  className={`px-2 py-0.5 rounded-full border text-[11px] font-bold ${TASK_STATUS_META[liveImmediateTask.status].badgeClass}`}
                >
                  {TASK_STATUS_META[liveImmediateTask.status].label}
                </span>
                {liveQueueState?.active && liveQueueState.loopEnabled && (
                  <span className="px-2 py-0.5 rounded-full border border-indigo-200 bg-indigo-50 text-indigo-700 text-[11px] font-bold inline-flex items-center gap-1">
                    <span className="material-symbols-outlined text-[13px]">repeat</span>
                    {liveQueueState.waitingNextRound
                      ? `Chuẩn bị Vòng #${liveQueueState.loopRound}`
                      : `Lặp liên tục · Vòng #${liveQueueState.loopRound}`}
                  </span>
                )}
                <span className="text-xs font-semibold text-slate-700">
                  {liveTaskProgress.completed}/{liveTaskProgress.total} đã xong ({liveTaskProgress.progressPercent}%)
                </span>
                {liveTaskProgress.processing > 0 && (
                  <span className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 text-[11px] font-semibold">
                    Đang đăng: {liveTaskProgress.processing}
                  </span>
                )}
                {liveTaskProgress.pending > 0 && (
                  <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[11px] font-medium">
                    Chờ chạy: {liveTaskProgress.pending}
                  </span>
                )}
                {liveTaskProgress.waitingConfirmation > 0 && (
                  <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px] font-medium">
                    Chờ đến lượt: {liveTaskProgress.waitingConfirmation}
                  </span>
                )}
                {liveTaskProgress.needsReview > 0 && (
                  <span className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 text-[11px] font-semibold">
                    Đã gửi / Cần kiểm tra: {liveTaskProgress.needsReview}
                  </span>
                )}
                {liveQueueState?.active && (liveQueueState.networkRetries ?? 0) > 0 && (
                  <span className="px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-semibold">
                    Mạng chậm — tự thử lại ({liveQueueState.networkRetries}/5)
                  </span>
                )}
                {liveTaskProgress.failed > 0 && (
                  <span className="px-2 py-0.5 rounded-md bg-rose-50 text-rose-700 text-[11px] font-semibold">
                    Lỗi: {liveTaskProgress.failed}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500">
                Điều khiển tạm dừng, tiếp tục hoặc xác nhận kết quả từng nhóm ngay tại đây.{' '}
                <Link to="/dashboard" className="font-semibold text-blue-600 hover:underline">
                  Tổng quan &amp; Lịch (bài hẹn giờ) →
                </Link>
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {!IS_DEMO_MODE && liveQueueState?.active && liveQueueState.waitingNextRound && (
                <button
                  type="button"
                  disabled={taskActionBusy}
                  onClick={() => void handleStopWaitingLoop()}
                  className="h-8 px-3 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1 shadow-xs"
                >
                  <span className="material-symbols-outlined text-[15px]">stop_circle</span>
                  Dừng lặp ngay
                </button>
              )}

              {!IS_DEMO_MODE &&
                liveImmediateTask.executionMode === 'MANUAL_GROUP' &&
                !liveQueueState?.waitingNextRound &&
                ['RUNNING', 'QUEUED', 'WAITING_CONFIRMATION', 'PAUSED'].includes(
                  liveImmediateTask.status
                ) && (
                  <button
                    type="button"
                    disabled={taskActionBusy}
                    onClick={() =>
                      void handleToggleLiveLoop(
                        liveImmediateTask,
                        !(liveQueueState?.active ? liveQueueState.loopEnabled : loopEnabled)
                      )
                    }
                    className={`h-8 px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-50 ${
                      (liveQueueState?.active ? liveQueueState.loopEnabled : loopEnabled)
                        ? 'border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-800'
                        : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                    }`}
                  >
                    <span className="material-symbols-outlined text-[15px]">repeat</span>
                    {(liveQueueState?.active ? liveQueueState.loopEnabled : loopEnabled)
                      ? 'Đang bật lặp (Tắt)'
                      : 'Bật lặp vòng'}
                  </button>
                )}

              {canPauseTask(liveImmediateTask) && (
                <button
                  type="button"
                  disabled={taskActionBusy}
                  onClick={() => void handlePauseLiveTask(liveImmediateTask)}
                  className="h-8 px-3 rounded-lg border border-orange-200 bg-orange-50 hover:bg-orange-100 disabled:opacity-50 text-orange-800 text-xs font-semibold inline-flex items-center gap-1"
                >
                  <span className="material-symbols-outlined text-[15px]">pause</span>
                  Tạm dừng
                </button>
              )}

              {(canResumeTask(liveImmediateTask) ||
                (!IS_DEMO_MODE &&
                  liveImmediateTask.executionMode === 'MANUAL_GROUP' &&
                  ['QUEUED', 'WAITING_CONFIRMATION', 'NEEDS_REVIEW', 'PARTIAL_FAILED'].includes(
                    liveImmediateTask.status
                  ) &&
                  liveTaskHasQueueWork &&
                  !liveTaskIsProcessing &&
                  !liveQueueState?.waitingNextRound)) && (
                <button
                  type="button"
                  disabled={taskActionBusy}
                  onClick={() => void handleResumeLiveTask(liveImmediateTask)}
                  className="h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1 shadow-xs"
                >
                  <span className="material-symbols-outlined text-[15px]">play_arrow</span>
                  Tiếp tục đăng
                </button>
              )}

              {liveTaskProgress.failed > 0 &&
                liveImmediateTask.status !== 'PAUSED' &&
                liveImmediateTask.status !== 'CANCELLED' && (
                  <button
                    type="button"
                    disabled={taskActionBusy}
                    onClick={() => void handleRetryFailedLiveTask(liveImmediateTask)}
                    className="h-8 px-3 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 disabled:opacity-50 text-blue-700 text-xs font-semibold inline-flex items-center gap-1"
                  >
                    <span className="material-symbols-outlined text-[15px]">refresh</span>
                    Thử lại lỗi ({liveTaskProgress.failed})
                  </button>
                )}

              <button
                type="button"
                onClick={() => setDrawerTaskId(liveImmediateTask.id)}
                className="h-8 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1"
              >
                <span className="material-symbols-outlined text-[15px]">fact_check</span>
                Chi tiết &amp; Xác nhận ({liveImmediateTask.items.length})
              </button>

              {canCancelTask(liveImmediateTask) && (
                <button
                  type="button"
                  disabled={taskActionBusy}
                  onClick={() => setCancellingLiveTaskOpen(true)}
                  className="h-8 px-3 rounded-lg border border-rose-200 bg-white hover:bg-rose-50 disabled:opacity-50 text-rose-700 text-xs font-semibold inline-flex items-center gap-1"
                >
                  <span className="material-symbols-outlined text-[15px]">cancel</span>
                  Hủy
                </button>
              )}

              <button
                type="button"
                title="Ẩn khung theo dõi này"
                onClick={() => {
                  setDismissedTaskId(liveImmediateTask.id);
                  if (liveTaskId === liveImmediateTask.id) setLiveTaskId(null);
                }}
                className="h-8 w-8 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-500 inline-flex items-center justify-center"
              >
                <span className="material-symbols-outlined text-[16px]">close</span>
              </button>
            </div>
          </div>

          {!IS_DEMO_MODE && liveQueueState?.active && queueCountdownText && (
            <div className="px-3 py-2 rounded-lg bg-indigo-50 border border-indigo-200 text-xs text-indigo-900 flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold">
                {liveQueueState.waitingNextRound
                  ? `Đã xong vòng vừa rồi — nghỉ ${liveQueueState.loopDelayMinutes} phút, tự quay lại Vòng #${liveQueueState.loopRound} sau ${queueCountdownText}`
                  : (liveQueueState.groupsPerBatch ?? 1) > 1
                  ? `Đã xong cụm vừa rồi — nghỉ trước cụm ${liveQueueState.groupsPerBatch} nhóm kế tiếp sau ${queueCountdownText}`
                  : `Đang chờ giãn cách giữa 2 nhóm — nhóm kế tiếp sau ${queueCountdownText}`}
              </span>
              {liveQueueState.loopEnabled && !liveQueueState.waitingNextRound && (
                <span className="text-[11px] text-indigo-700">
                  Hết lượt sẽ nghỉ {liveQueueState.loopDelayMinutes} phút rồi tự đăng lại
                </span>
              )}
            </div>
          )}

          {!IS_DEMO_MODE && !syncStatus?.safetyLock?.locked && liveQueueState?.lastLoopError && (
            <div className="px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
              Đã dừng chế độ lặp: {liveQueueState.lastLoopError}
            </div>
          )}

          <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
            <div
              className={`h-full transition-all duration-300 ${
                liveImmediateTask.status === 'COMPLETED'
                  ? 'bg-emerald-500'
                  : liveImmediateTask.status === 'PAUSED'
                  ? 'bg-orange-500'
                  : liveImmediateTask.status === 'FAILED'
                  ? 'bg-rose-500'
                  : 'bg-blue-600'
              }`}
              style={{ width: `${liveTaskProgress.progressPercent}%` }}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-40 overflow-y-auto pr-0.5">
            {liveImmediateTask.items.map((item) => {
              const itemMeta = TASK_ITEM_STATUS_META[item.status];
              return (
                <button
                  key={item.id}
                  type="button"
                  title={item.errorMessage ?? undefined}
                  onClick={() => setDrawerTaskId(liveImmediateTask.id)}
                  className="text-left px-2.5 py-1.5 rounded-lg border border-slate-200 hover:border-blue-300 hover:bg-slate-50/70 transition-colors flex flex-col gap-0.5"
                >
                  <div className="flex items-center justify-between gap-2 w-full">
                    <span className="text-[11px] font-medium text-slate-800 truncate">
                      {item.destinationNameSnapshot}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded-full border text-[10px] font-semibold shrink-0 ${itemMeta.badgeClass}`}
                    >
                      {itemMeta.label}
                    </span>
                  </div>
                  {item.status === 'FAILED' && item.errorMessage && (
                    <span className="text-[10px] text-rose-600 truncate block w-full">
                      {item.errorMessage}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </section>
      )}

      {IS_DESKTOP_APP && <section aria-label="Cấu hình riêng từng hồ sơ" className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap gap-2 justify-between"><div><p className="font-semibold text-sm">Đang chỉnh: {selectedAccount?.displayName} · {profileSaveError ? 'Chưa lưu được' : hydratedProfile === profileScope ? 'Tự động lưu riêng cho hồ sơ này' : 'Đang tải cấu hình…'}</p><p className="text-xs text-slate-500 mt-1">Soạn bài, thêm ảnh và chọn nhóm ngay bên dưới. Đổi hồ sơ để chuẩn bị bộ khác, rồi tick các hồ sơ muốn chạy song song.</p></div>
          {syncStatus?.queue?.active && <button type="button" disabled={taskActionBusy} onClick={() => void handleStopWaitingLoop()} className="text-xs border border-amber-300 rounded-lg px-3 py-2 text-amber-800">Dừng hàng đợi hiện tại</button>}
        </div>
        {profileSaveError && <p role="alert" className="text-sm text-rose-700">{profileSaveError}</p>}
        {!syncStatus?.queue?.active && Boolean(syncStatus?.activeAccountIds?.length) && <p role="status" className="text-sm text-amber-800">Đang dừng lượt cũ. Chờ xử lý xong trước khi bắt đầu đợt mới.</p>}
        {multiPanelOpen && <div className="space-y-3" aria-label="Chọn tài khoản đăng nhiều TK">
        <p className="text-xs text-slate-600">Giãn cách và lặp ở đây dùng chung cho toàn bộ đợt nhiều TK; nội dung, ảnh/video và nhóm lấy riêng từ từng hồ sơ.</p>
        <div className="flex flex-wrap gap-3 items-end text-xs">
          <label className="space-y-1">Giãn cách chung (phút)<input aria-label="Giãn cách chung" type="number" min={1} max={1440} disabled={parallelStartBusy} value={multiDelayMinutes} onChange={event => setMultiDelayMinutes(Math.max(1, Math.min(1440, Math.round(Number(event.target.value)) || 1)))} className="block w-24 border rounded-lg p-2" /></label>
          <label className="flex gap-2 items-center py-2"><input type="checkbox" disabled={parallelStartBusy} checked={multiLoopEnabled} onChange={event => setMultiLoopEnabled(event.target.checked)} />Lặp lại khi tất cả TK đã xong</label>
          {multiLoopEnabled && <label className="space-y-1">Nghỉ chung giữa hai vòng (phút)<input aria-label="Nghỉ chung giữa hai vòng" type="number" min={1} max={1440} disabled={parallelStartBusy} value={multiLoopDelayMinutes} onChange={event => setMultiLoopDelayMinutes(Math.max(1, Math.min(1440, Math.round(Number(event.target.value)) || 1)))} className="block w-24 border rounded-lg p-2" /></label>}
        </div>
        <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-2">{preparedProfiles.map(profile => <div key={profile.account.id} className={`rounded-lg border p-3 text-xs ${profile.account.id === selectedAccountId ? 'border-blue-300 bg-blue-50' : 'border-slate-200'}`}>
          <label className="flex items-center gap-2 font-semibold"><input type="checkbox" aria-label={`Chạy song song: ${profile.account.displayName}`} disabled={parallelStartBusy || (!parallelAccountIds.includes(profile.account.id) && parallelAccountIds.length >= 10)} checked={parallelAccountIds.includes(profile.account.id)} onChange={() => { parallelSelectionTouched.current = true; setParallelAccountIds(previous => previous.includes(profile.account.id) ? previous.filter(id => id !== profile.account.id) : [...previous, profile.account.id]); }} />{profile.account.displayName}</label>
          <p className="mt-2 text-slate-600">{profile.plan ? `${new Set(profile.plan.pairs.map(pair => pair.post.id)).size} bài đã lưu · ${profile.plan.pairs.length} lượt nhóm` : profile.error}</p>
          <button type="button" disabled={parallelStartBusy} className="mt-2 text-blue-700 font-semibold" onClick={() => { handleAccountChange(profile.account.id); setTargetType('GROUP'); }}>Chỉnh hồ sơ này</button>
        </div>)}</div>
        <p className="text-xs text-slate-600">Đã chọn {parallelAccountIds.length} hồ sơ · Tối đa 2 tài khoản hoạt động đồng thời. Tài khoản xong trước sẽ chờ; tất cả xong mới nghỉ chung và bắt đầu vòng mới.</p>
        <button type="button" disabled={parallelStartBusy || (IS_DESKTOP_APP && hydratedProfile !== profileScope)} onClick={() => void handleStartPreparedParallel()} className="rounded-lg bg-blue-600 text-white px-4 py-2 font-semibold text-sm disabled:opacity-50">{parallelStartBusy ? 'Đang chuẩn bị…' : parallelBatch.current?.ids.size ? 'Tiếp tục đợt đã lưu' : 'Bắt đầu đăng nhiều TK'}</button>
        {parallelBatch.current?.ids.size ? <button type="button" disabled={parallelStartBusy} className="text-xs text-amber-800 underline" onClick={() => { parallelBatch.current = null; addToast('info', 'Đã bỏ đợt đang chuẩn bị', 'Các tác vụ đã lưu vẫn ở Tổng quan; chưa được khởi chạy.'); }}>Bỏ đợt đang chuẩn bị ({parallelBatch.current.ids.size} tác vụ đã lưu)</button> : null}
        </div>}
      </section>}
      {/* Main 2-Column Workspace */}
      <div inert={parallelStartBusy || (IS_DESKTOP_APP && hydratedProfile !== profileScope)} className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* LEFT COLUMN: 10 Draft Slots & Editor */}
        <section className="xl:col-span-7 bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h1 className="text-sm font-bold text-slate-900">
                Soạn nội dung bài viết
              </h1>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Chọn khung bài để soạn thảo; tích ô chọn nếu muốn gộp nhiều bài trong cùng lượt đăng.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  if (requireAuth('Đăng nhập để mở thư viện bài viết đã lưu.')) {
                    setShowSavedDrawer((s) => !s);
                  }
                }}
                className="h-8 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <span className="material-symbols-outlined text-[16px]">bookmarks</span>
                Bài đã lưu ({savedPosts.length})
              </button>
            </div>
          </div>

          {/* Saved Posts Collapsible Shelf */}
          {showSavedDrawer && (
            <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 space-y-2.5">
              <div className="flex items-center justify-between">
                <p className="text-xs font-bold text-slate-800">Thư viện bài viết đã lưu</p>
                <button
                  type="button"
                  onClick={() => setShowSavedDrawer(false)}
                  className="text-xs text-slate-500 hover:text-slate-800"
                >
                  Thu gọn
                </button>
              </div>
              {savedPosts.length === 0 ? (
                <p className="text-xs text-slate-500 py-2">
                  Chưa có bài viết mẫu nào được lưu.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-52 overflow-y-auto">
                  {savedPosts.map((sp) => (
                    <div
                      key={sp.id}
                      className="p-3 rounded-lg bg-white border border-slate-200 flex flex-col justify-between gap-2"
                    >
                      <div>
                        <p className="text-xs font-bold text-slate-900 truncate">
                          {sp.savedName ?? 'Bài viết mẫu'}
                        </p>
                        <p className="text-[11px] text-slate-500 line-clamp-2 mt-0.5">
                          {sp.content || sp.linkUrl || '(Chỉ có media đính kèm)'}
                        </p>
                        <div className="mt-1.5 flex items-center gap-2 text-[10px] text-slate-500">
                          {sp.media.length > 0 && (
                            <span className="px-1.5 py-0.5 rounded bg-slate-100">
                              {sp.media.length} tệp media
                            </span>
                          )}
                          {sp.linkUrl && (
                            <span className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-700">
                              Có link
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center justify-end gap-1.5 pt-1 border-t border-slate-100">
                        <button
                          type="button"
                          onClick={async () => await deleteSavedPost(sp.id)}
                          className="h-7 px-2 rounded text-[11px] font-medium text-rose-600 hover:bg-rose-50"
                        >
                          Xóa
                        </button>
                        <button
                          type="button"
                          onClick={() => handleLoadSavedPost(sp)}
                          className="h-7 px-2.5 rounded bg-blue-50 hover:bg-blue-100 text-blue-700 text-[11px] font-semibold"
                        >
                          Nạp vào Bài #{activeSlotNumber}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Draft Slot Tabs (5 clean primary tabs + expandable 6..10) */}
          <div className="px-5 pt-3.5 pb-3 border-b border-slate-100 space-y-2">
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
              {displayedDraftSlots.map((draft) => {
                const slot = draft.slotNumber ?? 1;
                const isEditing = slot === activeSlotNumber;
                const isChecked = selectedDraftIds.includes(draft.id);
                const hasContent = hasPublishableContent(draft);
                const assignedCount =
                  targetType === 'GROUP'
                    ? (groupIdsByDraftId[draft.id] ?? []).filter((id) => profileGroupIdSet.has(id)).length
                    : (pageIdsByDraftId[draft.id] ?? []).filter((id) => accountPageIdSet.has(id)).length;

                return (
                  <div
                    key={draft.id}
                    className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs transition-colors ${
                      isEditing
                        ? 'bg-blue-50 border-blue-400 text-blue-800 font-bold'
                        : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={isChecked}
                      onChange={() => toggleDraftSelection(draft.id, slot)}
                      aria-label={`Chọn Bài ${slot} để đăng`}
                      title={`Chọn Bài ${slot} để đưa vào tác vụ đăng`}
                      className="rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer shrink-0"
                    />
                    <button
                      type="button"
                      onClick={() => setActiveSlotNumber(slot)}
                      className="flex items-center justify-between gap-1 flex-1 min-w-0"
                    >
                      <span className="truncate">Bài {slot}</span>
                      <span className="flex items-center gap-1 shrink-0">
                        {assignedCount > 0 && (
                          <span
                            className="px-1 rounded bg-blue-100 text-blue-700 text-[10px] font-bold"
                            title={`Đã gán ${assignedCount} đích đăng riêng cho Bài ${slot}`}
                          >
                            {assignedCount}
                          </span>
                        )}
                        {hasContent && (
                          <span
                            className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0"
                            title="Đã có nội dung hợp lệ"
                          />
                        )}
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>
            {!hasContentInExtraSlots && activeSlotNumber <= 5 && (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setShowExtraSlots((prev) => !prev)}
                  className="text-[11px] font-medium text-slate-500 hover:text-blue-600 inline-flex items-center gap-1"
                >
                  <span className="material-symbols-outlined text-[14px]">
                    {showingAllSlots ? 'expand_less' : 'expand_more'}
                  </span>
                  {showingAllSlots ? 'Thu gọn Bài 6–10' : 'Hiện thêm Bài 6–10'}
                </button>
              </div>
            )}
          </div>

          {/* Active Draft Editor */}
          {activeDraft && (
            <div className="p-5 space-y-4">
              <div className="flex items-center justify-between text-xs">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-slate-900">
                    Đang chỉnh sửa: Bài nháp #{activeSlotNumber}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                      hasPublishableContent(activeDraft)
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    {hasPublishableContent(activeDraft) ? 'Hợp lệ để đăng' : 'Chưa có nội dung'}
                  </span>
                </div>
                <span className="text-[11px] text-slate-500">
                  Đã chọn {selectedDraftIds.length} bài để đăng
                </span>
              </div>

              {/* Text Content */}
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                  <label htmlFor="draft-content" className="block text-xs font-semibold text-slate-700">
                    Nội dung bài viết (tùy chọn nếu đã có ảnh/video hoặc link)
                  </label>
                  <button
                    type="button"
                    onClick={() => void handleInsertSpintax()}
                    title="Chèn cú pháp đảo câu ngẫu nhiên cho từng nhóm"
                    className="h-6 px-2 rounded-md border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-[11px] font-semibold inline-flex items-center gap-1"
                  >
                    <span className="material-symbols-outlined text-[13px]">shuffle</span>
                    Chèn đảo câu {'{A|B}'}
                  </button>
                </div>
                <textarea
                  ref={draftContentRef}
                  id="draft-content"
                  rows={6}
                  value={activeDraft.content}
                  onChange={async (e) => {
                    const nextVal = e.target.value;
                    if (!currentUser) {
                      setGuestDraftContentBySlot((prev) => ({
                        ...prev,
                        [activeSlotNumber]: {
                          content: nextVal,
                          linkUrl: prev[activeSlotNumber]?.linkUrl ?? null,
                        },
                      }));
                      return;
                    }
                    await updateDraftSlot(activeSlotNumber, { content: nextVal });
                  }}
                  placeholder="Nhập nội dung bài viết Facebook của bạn tại đây..."
                  className="w-full p-3.5 rounded-xl border border-slate-200 text-sm text-slate-900 leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-500/25 focus:border-blue-500 resize-y"
                />
                <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500">
                  <span>{activeDraft.content.length} ký tự</span>
                  <span>
                    {!currentUser
                      ? 'Đang soạn thử (đăng nhập để lưu nháp & đăng bài)'
                      : IS_DEMO_MODE
                      ? 'Tự động lưu nháp cục bộ (DEMO)'
                      : 'Tự động lưu nháp lên máy chủ'}
                  </span>
                </div>
              </div>

              {/* Link Attachment */}
              <div>
                <label htmlFor="draft-link" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Đường dẫn đính kèm (tùy chọn)
                </label>
                <input
                  id="draft-link"
                  type="url"
                  value={activeDraft.linkUrl ?? ''}
                  onChange={async (e) => {
                    const nextUrl = e.target.value || null;
                    if (!currentUser) {
                      setGuestDraftContentBySlot((prev) => ({
                        ...prev,
                        [activeSlotNumber]: {
                          content: prev[activeSlotNumber]?.content ?? '',
                          linkUrl: nextUrl,
                        },
                      }));
                      return;
                    }
                    await updateDraftSlot(activeSlotNumber, {
                      linkUrl: nextUrl,
                    });
                  }}
                  placeholder="https://example.com/san-pham"
                  className="w-full h-10 px-3.5 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/25 focus:border-blue-500"
                />
              </div>

              {/* Media Uploader */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-700">
                    Ảnh &amp; Video đính kèm ({activeDraft.media.length}/{MAX_MEDIA_PER_POST})
                  </label>
                  <span className={`text-[11px] px-2 py-0.5 rounded ${IS_DEMO_MODE ? 'text-amber-700 bg-amber-50' : 'text-slate-600 bg-slate-100'}`}>
                    {IS_DEMO_MODE ? 'Lưu tạm cục bộ (DEMO)' : 'Tự động tối ưu ảnh JPG · tối đa 16MB/tệp'}
                  </span>
                </div>

                <div
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    handleMediaFiles(e.dataTransfer.files);
                  }}
                  className="p-4 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-2.5">
                    <span className="material-symbols-outlined text-slate-400 text-[22px]">
                      add_photo_alternate
                    </span>
                    <div className="text-xs">
                      <p className="font-semibold text-slate-700">
                        Kéo thả ảnh/video vào đây hoặc bấm chọn tệp
                      </p>
                      <p className="text-[11px] text-slate-500">
                        JPG, PNG, WEBP (tự đổi JPG), GIF (&le;20MB) · MP4, MOV (&le;100MB)
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (requireAuth('Đăng nhập để tải ảnh hoặc video lên bài viết.')) {
                        fileInputRef.current?.click();
                      }
                    }}
                    className="h-8 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold"
                  >
                    Chọn ảnh / video
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime"
                    onChange={(e) => {
                      handleMediaFiles(e.target.files);
                      e.target.value = '';
                    }}
                    className="hidden"
                  />
                </div>

                {activeDraft.media.length > 0 && (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    {activeDraft.media.map((m, idx) => (
                      <div
                        key={m.id}
                        className="rounded-lg border border-slate-200 bg-white overflow-hidden flex flex-col"
                      >
                        <div className="aspect-video bg-slate-100 relative flex items-center justify-center overflow-hidden">
                          <MediaPreview media={m} className="w-full h-full" />
                          <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-slate-900/70 text-white text-[10px] font-mono">
                            #{idx + 1}
                          </span>
                        </div>
                        <div className="p-2 flex items-center justify-between gap-1 text-[11px]">
                          <div className="min-w-0">
                            <p className="font-medium text-slate-800 truncate">{m.originalName}</p>
                            <p className="text-[10px] text-slate-500">
                              {formatFileSize(m.sizeBytes)}
                            </p>
                          </div>
                          <div className="flex items-center gap-0.5 shrink-0">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => handleReorderMedia(idx, -1)}
                              aria-label="Di chuyển trái"
                              className="p-1 rounded hover:bg-slate-100 disabled:opacity-30"
                            >
                              <span className="material-symbols-outlined text-[15px]">
                                chevron_left
                              </span>
                            </button>
                            <button
                              type="button"
                              disabled={idx === activeDraft.media.length - 1}
                              onClick={() => handleReorderMedia(idx, 1)}
                              aria-label="Di chuyển phải"
                              className="p-1 rounded hover:bg-slate-100 disabled:opacity-30"
                            >
                              <span className="material-symbols-outlined text-[15px]">
                                chevron_right
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRemoveMedia(m.id)}
                              aria-label="Xóa tệp"
                              className="p-1 rounded text-rose-600 hover:bg-rose-50"
                            >
                              <span className="material-symbols-outlined text-[15px]">delete</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Save Template Inline Form or Action Bar */}
              {saveTemplateOpen ? (
                <form
                  onSubmit={handleSaveTemplate}
                  className="p-3.5 rounded-xl bg-blue-50/70 border border-blue-200 flex flex-wrap items-center gap-2"
                >
                  <input
                    type="text"
                    value={templateName}
                    onChange={(e) => setTemplateName(e.target.value)}
                    required
                    placeholder="Đặt tên cho bài viết lưu mẫu..."
                    className="flex-1 min-w-[200px] h-9 px-3 rounded-lg border border-blue-200 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/25"
                  />
                  <button
                    type="submit"
                    className="h-9 px-3.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
                  >
                    Lưu mẫu
                  </button>
                  <button
                    type="button"
                    onClick={() => setSaveTemplateOpen(false)}
                    className="h-9 px-3 rounded-lg bg-white border border-slate-200 text-slate-600 text-xs font-semibold"
                  >
                    Hủy
                  </button>
                </form>
              ) : (
                <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (!currentUser) {
                        setGuestDraftContentBySlot((prev) => ({
                          ...prev,
                          [activeSlotNumber]: { content: '', linkUrl: null },
                        }));
                        return;
                      }
                      setResetSlotConfirmOpen(true);
                    }}
                    className="h-8 px-3 rounded-lg text-xs font-semibold text-rose-600 hover:bg-rose-50 inline-flex items-center gap-1"
                  >
                    <span className="material-symbols-outlined text-[16px]">delete_sweep</span>
                    Xóa trắng Bài #{activeSlotNumber}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (requireAuth('Đăng nhập để lưu bài viết vào thư viện mẫu.')) {
                        setSaveTemplateOpen(true);
                      }
                    }}
                    className="h-8 px-3.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <span className="material-symbols-outlined text-[16px]">bookmark_add</span>
                    Lưu làm bài mẫu
                  </button>
                </div>
              )}
            </div>
          )}
        </section>

        {/* RIGHT COLUMN: Groups OR Fanpages Selector */}
        <section className="xl:col-span-5 bg-white rounded-xl border border-slate-200 overflow-hidden">
          {targetType === 'GROUP' ? (
            <>
              <div className="px-5 py-3.5 border-b border-slate-100 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">
                      Danh sách Nhóm Facebook ({profileGroups.length}/{usageSummary.groupsLimit || '∞'})
                    </h2>
                    <p className="text-[11px] text-slate-500">
                      Đang gán cho <span className="font-bold text-slate-800">Bài nháp #{activeSlotNumber}</span>:{' '}
                      <span className="font-bold text-blue-700">{selectedGroupIds.length}</span> nhóm đích
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        if (!requireAuth('Đăng nhập để thêm nhóm Facebook mới.')) return;
                        setEditingGroup(null);
                        setGroupModalOpen(true);
                      }}
                      className="h-8 px-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1"
                    >
                      <span className="material-symbols-outlined text-[16px]">add</span>
                      Thêm nhóm
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (!requireAuth('Đăng nhập để nhập danh sách nhóm từ CSV.')) return;
                        setCsvModalOpen(true);
                      }}
                      className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1"
                    >
                      <span className="material-symbols-outlined text-[16px]">upload_file</span>
                      Nhập CSV
                    </button>
                    {!IS_DEMO_MODE && (
                      <button
                        type="button"
                        onClick={() => {
                          if (!requireAuth('Đăng nhập để lấy danh sách nhóm từ Facebook.')) return;
                          setFacebookGroupsOpen(true);
                        }}
                        className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold"
                      >
                        Lấy nhóm FB
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        if (!requireAuth('Đăng nhập để xuất danh sách nhóm CSV.')) return;
                        handleExportCsv();
                      }}
                      className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1"
                    >
                      <span className="material-symbols-outlined text-[16px]">download</span>
                      {selectedGroupIds.length > 0
                        ? `Xuất CSV (${selectedGroupIds.length})`
                        : 'Xuất CSV'}
                    </button>
                  </div>
                </div>

                {!IS_DEMO_MODE && (
                  <div className="px-3 py-2 rounded-lg bg-slate-50 border border-slate-200/80 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div className="min-w-0 flex-1 text-slate-600">
                      {syncStatus?.syncedAt ? (
                        <p className="truncate" title={syncStatus.complete ? 'Đã đồng bộ phần hiển thị' : 'Cuộn trang Nhóm FB trên Chrome rồi bấm Quét tiếp để nạp thêm'}>
                          <span className="font-semibold text-slate-800">Đồng bộ:</span>{' '}
                          {formatVietnamDateTime(syncStatus.syncedAt)} · {syncStatus.readCount} nhóm
                          {syncStatus.facebookProfileName ? ` (${syncStatus.facebookProfileName})` : ''}
                        </p>
                      ) : (
                        <p className="text-slate-500">
                          {currentUser
                            ? 'Mở trang Nhóm FB trên Chrome rồi bấm Quét tiếp để đồng bộ nhanh.'
                            : 'Extension tự động đồng bộ nhóm bạn đã tham gia khi đăng nhập.'}
                        </p>
                      )}
                      {syncStatus?.lastError && (
                        <p className="text-rose-700 font-medium mt-0.5 truncate">
                          Lỗi đồng bộ: {syncStatus.lastError}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          if (!requireAuth('Đăng nhập để mở nhanh trang Nhóm Facebook trên Chrome.')) return;
                          if (currentUser) {
                            void openFacebookGroupsJoins(currentUser.id, selectedAccountId).catch((cause) =>
                              addToast('warning', 'Không mở được trang Nhóm FB', (cause as Error).message)
                            );
                          }
                        }}
                        className="h-7 px-2.5 rounded-md border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 font-semibold"
                      >
                        Mở Nhóm FB
                      </button>
                      <button
                        type="button"
                        disabled={scanningGroups}
                        onClick={handleQuickScanGroups}
                        className="h-7 px-2.5 rounded-md bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 text-white font-semibold"
                      >
                        {scanningGroups ? 'Đang quét...' : 'Quét tiếp'}
                      </button>
                    </div>
                  </div>
                )}

                {/* Search & Approval Filter */}
                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <span className="material-symbols-outlined text-[17px] text-slate-400 absolute left-3 top-1/2 -translate-y-1/2">
                      search
                    </span>
                    <input
                      type="text"
                      value={groupSearch}
                      onChange={(e) => setGroupSearch(e.target.value)}
                      placeholder="Tìm theo tên nhóm, URL hoặc UID..."
                      className="w-full h-9 pl-9 pr-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/25"
                    />
                  </div>
                  <select
                    value={approvalFilter}
                    onChange={(e) =>
                      setApprovalFilter(e.target.value as 'ALL' | 'YES' | 'NO' | 'UNKNOWN')
                    }
                    aria-label="Lọc theo duyệt bài"
                    className="h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-700"
                  >
                    <option value="ALL">Mọi trạng thái duyệt</option>
                    <option value="NO">Không cần duyệt</option>
                    <option value="YES">Cần duyệt bài</option>
                    <option value="UNKNOWN">Chưa xác định</option>
                  </select>
                </div>

                {/* Many-to-many Group Collections Filter Bar */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setActiveCollectionId('ALL')}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border transition-colors ${
                        activeCollectionId === 'ALL'
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      Tất cả ({profileGroups.length})
                    </button>
                    {collections.map((col) => {
                      const isActive = activeCollectionId === col.id;
                      const count = groupCountByCollection.get(col.id) ?? 0;
                      return (
                        <div
                          key={col.id}
                          className={`inline-flex items-center rounded-md border text-[11px] ${
                            isActive
                              ? 'bg-blue-600 text-white border-blue-600'
                              : 'bg-white text-slate-700 border-slate-200'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => setActiveCollectionId(col.id)}
                            className="px-2.5 py-1 font-semibold"
                          >
                            {col.name} ({count})
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingCollection(col);
                              setCollectionModalOpen(true);
                            }}
                            aria-label={`Đổi tên bộ sưu tập ${col.name}`}
                            className={`px-1 py-1 opacity-75 hover:opacity-100 ${
                              isActive ? 'text-white' : 'text-slate-500'
                            }`}
                          >
                            <span className="material-symbols-outlined text-[13px]">edit</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeletingCollection(col)}
                            aria-label={`Xóa bộ sưu tập ${col.name}`}
                            className={`pr-1.5 py-1 opacity-75 hover:opacity-100 ${
                              isActive ? 'text-white' : 'text-rose-500'
                            }`}
                          >
                            <span className="material-symbols-outlined text-[13px]">close</span>
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  {/* Select All + Save Collection + Optional Copy Mapping */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={allVisibleGroupsSelected}
                        onChange={handleToggleAllVisibleGroups}
                        disabled={filteredGroups.length === 0}
                        className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                      />
                      <span className="font-medium">
                        Chọn tất cả đang hiển thị ({filteredGroups.length})
                      </span>
                    </label>
                    <div className="flex items-center gap-3">
                      {selectedDraftIds.length > 1 && selectedGroupIds.length > 0 && (
                        <button
                          type="button"
                          onClick={handleCopyActiveDestinationsToSelectedDrafts}
                          className="text-[11px] font-semibold text-slate-600 hover:text-blue-700 hover:underline"
                        >
                          Áp dụng cho {selectedDraftIds.length} bài đã chọn
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={selectedGroupIds.length === 0}
                        onClick={() => {
                          setEditingCollection(null);
                          setCollectionModalOpen(true);
                        }}
                        className="text-xs font-semibold text-blue-600 hover:underline disabled:text-slate-400 disabled:no-underline"
                      >
                        + Lưu thành bộ sưu tập ({selectedGroupIds.length})
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* Group Items List */}
              <div className="divide-y divide-slate-100 max-h-[540px] overflow-y-auto">
                {filteredGroups.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500 space-y-2.5">
                    <span className="material-symbols-outlined text-[32px] text-slate-300">
                      groups
                    </span>
                    <p>
                      {!currentUser
                        ? 'Đăng nhập để đồng bộ tự động danh sách Nhóm Facebook của bạn hoặc nhập danh sách nhóm.'
                        : profileGroups.length === 0
                        ? 'Chưa có nhóm Facebook nào cho hồ sơ này. Hãy bấm "Lấy nhóm FB", "Thêm nhóm" hoặc "Nhập CSV".'
                        : 'Không tìm thấy nhóm phù hợp với bộ lọc hiện tại.'}
                    </p>
                    {!currentUser && (
                      <button
                        type="button"
                        onClick={() => openAuthModal({ mode: 'login' })}
                        className="h-8 px-3.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        <span className="material-symbols-outlined text-[15px]">login</span>
                        Đăng nhập ngay
                      </button>
                    )}
                  </div>
                ) : (
                  filteredGroups.map((group) => {
                    const checked = selectedGroupIds.includes(group.id);
                    const groupCols = collectionsByGroupId.get(group.id) ?? [];
                    return (
                      <div
                        key={group.id}
                        className={`p-3.5 flex items-start gap-3 transition-colors ${
                          checked ? 'bg-blue-50/40' : 'hover:bg-slate-50/70'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => handleToggleGroup(group.id)}
                          aria-label={`Chọn nhóm ${group.groupName}`}
                          className="mt-1 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                        />
                        <AvatarImage
                          src={group.avatarUrl}
                          alt={group.groupName}
                          className="w-9 h-9 rounded-lg object-cover border border-slate-200 shrink-0 mt-0.5"
                          fallback={
                            <div className="w-9 h-9 rounded-lg bg-slate-100 text-slate-400 flex items-center justify-center border border-slate-200 shrink-0 mt-0.5">
                              <span className="material-symbols-outlined text-[18px]">groups</span>
                            </div>
                          }
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between gap-2">
                            <p className="text-xs font-bold text-slate-900 leading-snug">
                              {group.groupName}
                            </p>
                            <div className="flex items-center gap-0.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingGroup(group);
                                  setGroupModalOpen(true);
                                }}
                                aria-label={`Sửa nhóm ${group.groupName}`}
                                className="p-1 rounded text-slate-400 hover:text-blue-600 hover:bg-blue-50"
                              >
                                <span className="material-symbols-outlined text-[15px]">edit</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeletingGroup(group)}
                                aria-label={`Xóa nhóm ${group.groupName}`}
                                className="p-1 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                              >
                                <span className="material-symbols-outlined text-[15px]">
                                  delete
                                </span>
                              </button>
                            </div>
                          </div>

                          <a
                            href={group.groupUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-[11px] text-blue-600 hover:underline truncate block mt-0.5"
                          >
                            {group.groupUrl}
                          </a>

                          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10px]">
                            {group.memberCount !== null && (
                              <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-medium">
                                {formatMemberCount(group.memberCount)} thành viên
                              </span>
                            )}
                            <span
                              className={`px-1.5 py-0.5 rounded font-medium ${
                                group.requiresApproval === true
                                  ? 'bg-amber-50 text-amber-800'
                                  : group.requiresApproval === false
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : 'bg-slate-100 text-slate-500'
                              }`}
                            >
                              {group.requiresApproval === true
                                ? 'Cần duyệt'
                                : group.requiresApproval === false
                                ? 'Đăng ngay'
                                : 'Chưa rõ duyệt'}
                            </span>
                            {groupCols.map((c) => (
                              <span
                                key={c.id}
                                className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 font-medium"
                              >
                                {c.name}
                              </span>
                            ))}
                          </div>
                          {group.notes && (
                            <p className="text-[11px] text-slate-500 mt-1.5 line-clamp-1">
                              Ghi chú: {group.notes}
                            </p>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </>
          ) : (
            /* FANPAGE TAB */
            <div className="p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    Fanpage đích cho Bài nháp #{activeSlotNumber}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Chỉ các Fanpage có quyền đăng bài (<code className="font-mono">canPublish = true</code>)
                    và thuộc hồ sơ đã kết nối Meta OAuth mới có thể chọn.
                  </p>
                </div>
                {selectedDraftIds.length > 1 && selectedPageIds.length > 0 && (
                  <button
                    type="button"
                    onClick={handleCopyActiveDestinationsToSelectedDrafts}
                    className="text-xs font-semibold text-blue-600 hover:underline"
                  >
                    Áp dụng cho {selectedDraftIds.length} bài đã chọn
                  </button>
                )}
              </div>

              {!selectedAccount ||
              selectedAccount.connectionType !== 'META_OAUTH' ||
              selectedAccount.status !== 'CONNECTED' ? (
                <div className="p-5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-2.5">
                  <p className="font-bold">
                    Hồ sơ hiện tại chưa kết nối Meta OAuth hợp lệ
                  </p>
                  <p className="leading-relaxed">
                    Hồ sơ thủ công (UNVERIFIED) hoặc hồ sơ đã ngắt kết nối không thể đăng bài qua
                    Meta Page API. Vui lòng chọn hồ sơ Meta OAuth ở thanh trên hoặc kết nối mới.
                  </p>
                  <Link
                    to="/accounts"
                    className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline"
                  >
                    Đi tới trang Tài khoản &amp; Thiết bị
                    <span className="material-symbols-outlined text-[15px]">arrow_forward</span>
                  </Link>
                </div>
              ) : accountPages.length === 0 ? (
                <div className="p-6 text-center rounded-xl border border-dashed border-slate-200 text-xs text-slate-500 space-y-2">
                  <p>Hồ sơ này chưa có Fanpage nào được đồng bộ.</p>
                  <Link to="/accounts" className="font-semibold text-blue-600 hover:underline">
                    Đồng bộ Fanpage tại trang Tài khoản
                  </Link>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {accountPages.map((page) => {
                    const checked = selectedPageIds.includes(page.id);
                    return (
                      <label
                        key={page.id}
                        className={`p-3.5 rounded-xl border flex items-start gap-3 transition-colors ${
                          !page.canPublish
                            ? 'bg-slate-50 border-slate-200 opacity-70 cursor-not-allowed'
                            : checked
                            ? 'bg-blue-50/50 border-blue-400 cursor-pointer'
                            : 'bg-white border-slate-200 hover:bg-slate-50 cursor-pointer'
                        }`}
                      >
                        <input
                          type="checkbox"
                          disabled={!page.canPublish}
                          checked={checked}
                          onChange={() => handleTogglePage(page.id)}
                          className="mt-1 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-xs font-bold text-slate-900">{page.pageName}</p>
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                page.canPublish
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : 'bg-rose-50 text-rose-700'
                              }`}
                            >
                              {page.canPublish ? 'Có quyền đăng' : 'Không có quyền đăng'}
                            </span>
                          </div>
                          <p className="text-[11px] font-mono text-slate-500 mt-0.5">
                            Page UID: {page.pageUid}
                          </p>
                          <a
                            href={page.pageUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="text-[11px] text-blue-600 hover:underline block truncate mt-0.5"
                          >
                            {page.pageUrl}
                          </a>
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {/* Modals */}
      {facebookGroupsOpen && (
        <FacebookGroupsImportModal
          selectedAccountId={selectedAccountId || null}
          onClose={() => setFacebookGroupsOpen(false)}
        />
      )}
      <GroupFormModal
        open={groupModalOpen}
        editingGroup={editingGroup}
        selectedAccountId={selectedAccountId || null}
        onClose={() => setGroupModalOpen(false)}
        onSubmit={async (req, editingId) => {
          const res = editingId ? await updateGroup(editingId, req) : await createGroup(req);
          if (res.ok) {
            addToast(
              'success',
              editingId ? 'Đã cập nhật nhóm' : 'Đã thêm nhóm mới',
              res.data?.groupName
            );
          }
          return res;
        }}
      />

      <CsvImportModal
        open={csvModalOpen}
        existingGroups={profileGroups}
        selectedAccountId={selectedAccountId || null}
        onClose={() => setCsvModalOpen(false)}
        onConfirmImport={async (rows) => {
          const res = await importGroups(rows);
          if (res.ok && res.data) {
            addToast(
              'success',
              `Đã nhập ${res.data.inserted.length} nhóm từ CSV`,
              res.data.skippedCount > 0
                ? `Bỏ qua ${res.data.skippedCount} dòng trùng lặp hoặc vượt hạn mức.`
                : undefined
            );
          }
        }}
      />

      <CollectionModal
        open={collectionModalOpen}
        editingCollection={editingCollection}
        selectedGroupCount={selectedGroupIds.length}
        onClose={() => setCollectionModalOpen(false)}
        onSubmit={async (name, editingId) => {
          const res = editingId
            ? await renameCollection(editingId, name)
            : await createCollection(name, selectedGroupIds);
          if (res.ok) {
            addToast(
              'success',
              editingId ? 'Đã đổi tên bộ sưu tập' : 'Đã tạo bộ sưu tập nhóm',
              res.data?.name
            );
          }
          return res;
        }}
      />

      <ConfirmPublishModal
        open={confirmModalOpen}
        account={selectedAccount}
        targetType={targetType}
        executionMode={targetType === 'GROUP' ? 'MANUAL_GROUP' : 'META_PAGE_API'}
        scheduledAtIso={pendingScheduledIso}
        initialPairs={pendingPairs}
        postDelayMinutes={postDelayMinutes}
        onPostDelayChange={handlePostDelayChange}
        groupsPerBatch={groupsPerBatch}
        onGroupsPerBatchChange={IS_DESKTOP_APP ? handleGroupsPerBatchChange : undefined}
        antiSpamEnabled={antiSpamEnabled}
        onAntiSpamChange={handleAntiSpamChange}
        autoStartExtension={autoStartExtension}
        onAutoStartExtensionChange={setAutoStartExtension}
        loopEnabled={loopEnabled}
        onLoopEnabledChange={setLoopEnabled}
        loopDelayMinutes={loopDelayMinutes}
        onLoopDelayChange={setLoopDelayMinutes}
        onClose={() => setConfirmModalOpen(false)}
        onConfirm={handleConfirmCreateTask}
      />

      <ConfirmDialog
        open={Boolean(deletingGroup)}
        title="Xóa nhóm khỏi danh sách?"
        description={`Xóa "${deletingGroup?.groupName ?? ''}" chỉ xóa khỏi danh sách quản lý trong công cụ này, KHÔNG tự động rời nhóm Facebook của bạn.`}
        confirmLabel="Xóa khỏi công cụ"
        onCancel={() => setDeletingGroup(null)}
        onConfirm={async () => {
          if (deletingGroup) {
            await deleteGroup(deletingGroup.id);
            addToast('info', 'Đã xóa nhóm khỏi danh sách', deletingGroup.groupName);
          }
          setDeletingGroup(null);
        }}
      />

      <ConfirmDialog
        open={Boolean(deletingCollection)}
        title="Xóa bộ sưu tập nhóm?"
        description={`Xóa bộ sưu tập "${deletingCollection?.name ?? ''}" sẽ KHÔNG xóa các nhóm Facebook nằm bên trong bộ sưu tập này.`}
        confirmLabel="Xóa bộ sưu tập"
        onCancel={() => setDeletingCollection(null)}
        onConfirm={async () => {
          if (deletingCollection) {
            await deleteCollection(deletingCollection.id);
            if (activeCollectionId === deletingCollection.id) setActiveCollectionId('ALL');
            addToast('info', 'Đã xóa bộ sưu tập', deletingCollection.name);
          }
          setDeletingCollection(null);
        }}
      />

      <ConfirmDialog
        open={resetSlotConfirmOpen}
        title={`Xóa trắng Bài nháp #${activeSlotNumber}?`}
        description="Nội dung văn bản, liên kết và tệp media đang soạn trong khung bài nháp này sẽ bị xóa."
        confirmLabel="Xóa trắng"
        onCancel={() => setResetSlotConfirmOpen(false)}
        onConfirm={async () => {
          await resetDraftSlot(activeSlotNumber);
          setResetSlotConfirmOpen(false);
          addToast('info', `Đã xóa trắng Bài nháp #${activeSlotNumber}`);
        }}
      />

      <ConfirmDialog
        open={cancellingLiveTaskOpen}
        title="Hủy lượt đăng ngay này?"
        description="Extension sẽ dừng chạy các nhóm kế tiếp và các mục đang chờ sẽ chuyển sang Đã hủy. Bài nào đã đăng lên Facebook trước đó vẫn giữ nguyên."
        confirmLabel="Xác nhận hủy"
        onCancel={() => setCancellingLiveTaskOpen(false)}
        onConfirm={handleConfirmCancelLiveTask}
      />

      <TaskDrawer taskId={drawerTaskId} onClose={() => setDrawerTaskId(null)} />
    </div>
    </>
  );
};
