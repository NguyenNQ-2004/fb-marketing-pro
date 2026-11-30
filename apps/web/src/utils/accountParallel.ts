import type { FacebookAccount, FacebookGroup, Post } from '../types/domain';
import { normalizeFacebookGroupUrl, validatePostForPublish } from './validation';

export function parallelGroupKey(group: FacebookGroup): string {
  return group.groupUid || normalizeFacebookGroupUrl(group.groupUrl)?.toLowerCase() || group.id;
}

export function buildParallelAccountPlan(
  selections: Record<string, string[]>, accounts: FacebookAccount[], groups: FacebookGroup[], posts: Post[], accountPostIds: Record<string, string[]>
) {
  const ids = Object.keys(selections);
  if (ids.length < 2 || ids.length > 10) throw Error('Chọn từ 2 đến 10 tài khoản.');
  const used = new Set<string>();
  const facebookUids = new Set<string>();
  return ids.map(accountId => {
    const account = accounts.find(candidate => candidate.id === accountId && candidate.connectionType === 'MANUAL_PROFILE' && candidate.status !== 'DISCONNECTED');
    if (!account) throw Error('Hồ sơ cá nhân không còn khả dụng.');
    if (account.facebookUid && facebookUids.has(account.facebookUid)) throw Error('Hai hồ sơ đang dùng cùng tài khoản Facebook. Hãy chọn tài khoản khác nhau.');
    if (account.facebookUid) facebookUids.add(account.facebookUid);
    const accountPosts = (accountPostIds[accountId] ?? []).map(id => posts.find(post => post.id === id));
    if (!accountPosts.length || accountPosts.some(post => !post)) throw Error(`Chọn bài viết riêng cho ${account.displayName}.`);
    for (const post of accountPosts) {
      const validation = validatePostForPublish(post!);
      if (!validation.valid) throw Error(`${account.displayName} · Bài ${post!.slotNumber ?? ''}: ${validation.error}`);
    }
    const groupIds = [...new Set(selections[accountId])];
    if (!groupIds.length) throw Error(`Chọn ít nhất một nhóm cho ${account.displayName}.`);
    const pairs = groupIds.map((groupId, index) => {
      const group = groups.find(candidate => candidate.id === groupId && candidate.facebookAccountId === accountId);
      if (!group) throw Error(`Nhóm không thuộc hồ sơ ${account.displayName}.`);
      const key = parallelGroupKey(group);
      if (used.has(key)) throw Error('Một nhóm chỉ được chọn một lần trong lượt đăng song song.');
      used.add(key);
      return { group, post: accountPosts[index % accountPosts.length]! };
    });
    return { account, pairs };
  });
}

export function parallelPreview<T extends { pairs: unknown[] }>(entries: T[]): Array<{ entry: T; pair: T['pairs'][number] }> {
  const rows: Array<{ entry: T; pair: T['pairs'][number] }> = [];
  const count = Math.max(0, ...entries.map(entry => entry.pairs.length));
  for (let index = 0; index < count; index++) for (const entry of entries) {
    if (index < entry.pairs.length) rows.push({ entry, pair: entry.pairs[index] });
  }
  return rows;
}
