import type { FacebookAccount, FacebookGroup, Post } from '../types/domain';
import type { ProfileComposerSettings } from '../types/domain';
export type { ProfileComposerSettings } from '../types/domain';
import { validatePostForPublish } from './validation';
import { parallelGroupKey } from './accountParallel';

export const defaultProfileComposer = (): ProfileComposerSettings => ({
  activeSlotNumber: 1, selectedDraftIds: [], groupIdsByDraftId: {}, pageIdsByDraftId: {},
  postDelayMinutes: 2, antiSpamEnabled: true, loopEnabled: false, loopDelayMinutes: 10,
  groupSearch: '', activeCollectionId: 'ALL', approvalFilter: 'ALL', showExtraSlots: false,
});

export function composerStorageKey(userId: string, accountId?: string): string {
  return accountId ? `fbpostpro_profile_composer_v1:${userId}:${accountId}` : `fbpostpro_composer_ui_v1:${userId}`;
}

export function readProfileComposer(storage: Pick<Storage, 'getItem'>, userId: string, accountId: string, drafts: Post[], legacyDrafts: Post[] = [], saved?: ProfileComposerSettings): ProfileComposerSettings {
  const fallback = defaultProfileComposer();
  let raw: any = saved ?? null;
  if (!saved) try { raw = JSON.parse(storage.getItem(composerStorageKey(userId, accountId)) ?? storage.getItem(composerStorageKey(userId)) ?? 'null'); } catch {}
  if (!raw || typeof raw !== 'object') return fallback;
  const validIds = new Set(drafts.map(post => post.id));
  const remap = (id: string) => validIds.has(id) ? id : drafts.find(post => post.slotNumber === legacyDrafts.find(old => old.id === id)?.slotNumber)?.id;
  const assignments = (value: unknown) => {
    const clean: Record<string, string[]> = {};
    if (value && typeof value === 'object') for (const [id, ids] of Object.entries(value)) {
      const key = remap(id);
      if (key && Array.isArray(ids)) clean[key] = ids.filter((entry): entry is string => typeof entry === 'string');
    }
    return clean;
  };
  const minutes = (value: unknown, defaultValue: number) => typeof value === 'number' && Number.isFinite(value) ? Math.max(1, Math.min(1440, Math.round(value))) : defaultValue;
  return {
    ...fallback,
    activeSlotNumber: typeof raw.activeSlotNumber === 'number' && raw.activeSlotNumber >= 1 && raw.activeSlotNumber <= 10 ? Math.round(raw.activeSlotNumber) : 1,
    selectedDraftIds: Array.isArray(raw.selectedDraftIds) ? [...new Set(raw.selectedDraftIds.filter((id: unknown): id is string => typeof id === 'string').map(remap).filter(Boolean))] as string[] : [],
    groupIdsByDraftId: assignments(raw.groupIdsByDraftId), pageIdsByDraftId: assignments(raw.pageIdsByDraftId),
    postDelayMinutes: minutes(raw.postDelayMinutes, 2), loopDelayMinutes: minutes(raw.loopDelayMinutes, 10),
    antiSpamEnabled: typeof raw.antiSpamEnabled === 'boolean' ? raw.antiSpamEnabled : true,
    loopEnabled: raw.loopEnabled === true, groupSearch: typeof raw.groupSearch === 'string' ? raw.groupSearch : '',
    activeCollectionId: typeof raw.activeCollectionId === 'string' ? raw.activeCollectionId : 'ALL',
    approvalFilter: ['ALL', 'YES', 'NO', 'UNKNOWN'].includes(raw.approvalFilter) ? raw.approvalFilter : 'ALL',
    showExtraSlots: raw.showExtraSlots === true,
  };
}

export function buildSavedProfilePlan(account: FacebookAccount, posts: Post[], groups: FacebookGroup[], settings: ProfileComposerSettings) {
  const chosen = settings.selectedDraftIds.map(id => posts.find(post => post.id === id && post.facebookAccountId === account.id)).filter((post): post is Post => Boolean(post));
  if (!chosen.length) throw Error('Chưa tick bài viết trên trang chính.');
  for (const post of chosen) {
    const check = validatePostForPublish(post);
    if (!check.valid) throw Error(`Bài ${post.slotNumber}: ${check.error}`);
  }
  const groupMap = new Map(groups.filter(group => group.facebookAccountId === account.id).map(group => [group.id, group]));
  const pool = [...new Set(chosen.flatMap(post => settings.groupIdsByDraftId[post.id] ?? []))].filter(id => groupMap.has(id));
  if (!pool.length) throw Error('Chưa chọn nhóm cho các bài đã tick.');
  const pairs = settings.antiSpamEnabled
    ? pool.map((id, index) => ({ group: groupMap.get(id)!, post: chosen[index % chosen.length] }))
    : chosen.flatMap(post => {
      const assigned = (settings.groupIdsByDraftId[post.id] ?? []).filter(id => groupMap.has(id));
      if (!assigned.length) throw Error(`Bài ${post.slotNumber} chưa chọn nhóm.`);
      return assigned.map(id => ({ group: groupMap.get(id)!, post }));
    });
  return { account, pairs, settings };
}

export function validateParallelProfiles(plans: ReturnType<typeof buildSavedProfilePlan>[]) {
  if (plans.length < 2 || plans.length > 10) throw Error('Chọn từ 2 đến 10 hồ sơ đã cấu hình.');
  const seen = new Map<string, string>();
  const identities = new Set<string>();
  for (const plan of plans) {
    if (plan.account.status === 'DISCONNECTED') throw Error('Có hồ sơ đã ngắt kết nối.');
    if (plan.account.facebookUid && identities.has(plan.account.facebookUid)) throw Error('Hai hồ sơ đang dùng cùng tài khoản Facebook.');
    if (plan.account.facebookUid) identities.add(plan.account.facebookUid);
    for (const { group } of plan.pairs) {
      const key = parallelGroupKey(group);
      if (seen.has(key) && seen.get(key) !== plan.account.id) throw Error('Một nhóm đang được gán cho hai hồ sơ. Hãy chọn các nhóm khác nhau.');
      seen.set(key, plan.account.id);
    }
  }
}
