import type { FacebookGroup, GroupCollection, GroupCollectionItem, Post } from '../types/domain';
import { normalizeFacebookGroupUrl } from './validation';

export interface WorkspaceBackupPayload {
  schemaVersion: 1;
  exportedAt: string;
  groups: Array<{
    groupName: string;
    groupUrl: string;
    groupUid: string | null;
    avatarUrl: string | null;
    memberCount: number | null;
    requiresApproval: boolean | null;
    notes: string | null;
  }>;
  collections: Array<{
    name: string;
    groupUrls: string[];
  }>;
  savedPosts: Array<{
    savedName: string;
    content: string;
    linkUrl: string | null;
  }>;
  drafts: Array<{
    slotNumber: number;
    content: string;
    linkUrl: string | null;
  }>;
}

export function buildWorkspaceBackup(data: {
  groups: FacebookGroup[];
  collections: GroupCollection[];
  collectionItems: GroupCollectionItem[];
  savedPosts: Post[];
  draftPosts: Post[];
}): WorkspaceBackupPayload {
  const groupUrlById = new Map(data.groups.map((g) => [g.id, g.groupUrl]));
  return {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    groups: data.groups.map((g) => ({
      groupName: g.groupName,
      groupUrl: g.groupUrl,
      groupUid: g.groupUid ?? null,
      avatarUrl: g.avatarUrl ?? null,
      memberCount: g.memberCount ?? null,
      requiresApproval: g.requiresApproval ?? null,
      notes: g.notes ?? null,
    })),
    collections: data.collections.map((c) => ({
      name: c.name,
      groupUrls: data.collectionItems
        .filter((ci) => ci.collectionId === c.id)
        .map((ci) => groupUrlById.get(ci.groupId))
        .filter((u): u is string => Boolean(u)),
    })),
    savedPosts: data.savedPosts.map((p) => ({
      savedName: p.savedName ?? 'Bài viết mẫu',
      content: p.content,
      linkUrl: p.linkUrl ?? null,
    })),
    drafts: data.draftPosts
      .filter((d) => Boolean(d.content.trim() || d.linkUrl))
      .map((d) => ({
        slotNumber: d.slotNumber ?? 1,
        content: d.content,
        linkUrl: d.linkUrl ?? null,
      })),
  };
}

export function downloadWorkspaceBackup(payload: WorkspaceBackupPayload): string {
  const filename = `fb-post-pro-backup-${new Date().toISOString().slice(0, 10)}.json`;
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return filename;
}

export function parseWorkspaceBackup(rawText: string): WorkspaceBackupPayload {
  const parsed = JSON.parse(rawText) as Partial<WorkspaceBackupPayload>;
  if (!parsed || typeof parsed !== 'object' || parsed.schemaVersion !== 1) {
    throw new Error('File sao lưu không đúng định dạng FB POST PRO (schemaVersion = 1).');
  }

  const groups: WorkspaceBackupPayload['groups'] = [];
  for (const row of Array.isArray(parsed.groups) ? parsed.groups.slice(0, 2000) : []) {
    const cleanUrl = typeof row?.groupUrl === 'string' ? normalizeFacebookGroupUrl(row.groupUrl) : null;
    if (!cleanUrl || typeof row?.groupName !== 'string' || !row.groupName.trim()) continue;
    groups.push({
      groupName: row.groupName.trim().slice(0, 500),
      groupUrl: cleanUrl,
      groupUid: typeof row.groupUid === 'string' && /^\d+$/.test(row.groupUid) ? row.groupUid : null,
      avatarUrl:
        typeof row.avatarUrl === 'string' && /^https?:\/\//i.test(row.avatarUrl) ? row.avatarUrl : null,
      memberCount: typeof row.memberCount === 'number' && row.memberCount >= 0 ? Math.round(row.memberCount) : null,
      requiresApproval: typeof row.requiresApproval === 'boolean' ? row.requiresApproval : null,
      notes: typeof row.notes === 'string' ? row.notes.slice(0, 5000) : null,
    });
  }

  const savedPosts: WorkspaceBackupPayload['savedPosts'] = [];
  for (const sp of Array.isArray(parsed.savedPosts) ? parsed.savedPosts.slice(0, 200) : []) {
    if (!sp || typeof sp.content !== 'string') continue;
    const link = typeof sp.linkUrl === 'string' && /^https?:\/\//i.test(sp.linkUrl) ? sp.linkUrl : null;
    if (!sp.content.trim() && !link) continue;
    savedPosts.push({
      savedName: typeof sp.savedName === 'string' && sp.savedName.trim() ? sp.savedName.trim().slice(0, 200) : 'Bài mẫu khôi phục',
      content: sp.content.slice(0, 100000),
      linkUrl: link,
    });
  }

  const drafts: WorkspaceBackupPayload['drafts'] = [];
  for (const d of Array.isArray(parsed.drafts) ? parsed.drafts.slice(0, 10) : []) {
    if (!d || typeof d.slotNumber !== 'number' || d.slotNumber < 1 || d.slotNumber > 10) continue;
    if (typeof d.content !== 'string') continue;
    const link = typeof d.linkUrl === 'string' && /^https?:\/\//i.test(d.linkUrl) ? d.linkUrl : null;
    drafts.push({
      slotNumber: d.slotNumber,
      content: d.content.slice(0, 100000),
      linkUrl: link,
    });
  }

  const collections: WorkspaceBackupPayload['collections'] = [];
  for (const col of Array.isArray(parsed.collections) ? parsed.collections.slice(0, 100) : []) {
    if (!col || typeof col.name !== 'string' || !col.name.trim()) continue;
    const urls = Array.isArray(col.groupUrls)
      ? col.groupUrls
          .map((u) => (typeof u === 'string' ? normalizeFacebookGroupUrl(u) : null))
          .filter((u): u is string => Boolean(u))
      : [];
    collections.push({ name: col.name.trim().slice(0, 200), groupUrls: urls });
  }

  return {
    schemaVersion: 1,
    exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : new Date().toISOString(),
    groups,
    collections,
    savedPosts,
    drafts,
  };
}
