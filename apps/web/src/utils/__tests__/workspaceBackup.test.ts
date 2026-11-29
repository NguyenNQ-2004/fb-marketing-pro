import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWorkspaceBackup, parseWorkspaceBackup } from '../workspaceBackup.ts';

test('workspaceBackup builds and parses round-trip safely while stripping invalid entries', () => {
  const payload = buildWorkspaceBackup({
    groups: [
      {
        id: 'g1',
        userId: 'u1',
        facebookAccountId: null,
        groupName: 'Nhóm Test',
        groupUrl: 'https://www.facebook.com/groups/123456',
        groupUid: '123456',
        avatarUrl: 'https://scontent.xx.fbcdn.net/a.jpg',
        memberCount: 1500,
        requiresApproval: false,
        notes: 'ok',
        createdAt: '2026-11-29T00:00:00Z',
        updatedAt: '2026-11-29T00:00:00Z',
      },
    ],
    collections: [{ id: 'c1', userId: 'u1', name: 'VIP', createdAt: '2026-11-29T00:00:00Z', updatedAt: '2026-11-29T00:00:00Z' }],
    collectionItems: [{ collectionId: 'c1', groupId: 'g1', createdAt: '2026-11-29T00:00:00Z' }],
    savedPosts: [
      {
        id: 'p1',
        userId: 'u1',
        slotNumber: null,
        status: 'SAVED',
        savedName: 'Mẫu 1',
        content: 'Nội dung mẫu',
        linkUrl: 'https://example.com',
        media: [],
        createdAt: '2026-11-29T00:00:00Z',
        updatedAt: '2026-11-29T00:00:00Z',
      },
    ],
    draftPosts: [
      {
        id: 'd1',
        userId: 'u1',
        slotNumber: 1,
        status: 'DRAFT',
        savedName: null,
        content: 'Đang viết',
        linkUrl: null,
        media: [],
        createdAt: '2026-11-29T00:00:00Z',
        updatedAt: '2026-11-29T00:00:00Z',
      },
    ],
  });

  const restored = parseWorkspaceBackup(JSON.stringify(payload));
  assert.equal(restored.schemaVersion, 1);
  assert.equal(restored.groups.length, 1);
  assert.equal(restored.groups[0].groupUid, '123456');
  assert.equal(restored.collections.length, 1);
  assert.deepEqual(restored.collections[0].groupUrls, ['https://www.facebook.com/groups/123456']);
  assert.equal(restored.savedPosts.length, 1);
  assert.equal(restored.drafts.length, 1);

  assert.throws(() => parseWorkspaceBackup('{"schemaVersion":999}'));
});
