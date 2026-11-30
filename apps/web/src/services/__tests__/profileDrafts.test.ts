import assert from 'node:assert/strict';
import test from 'node:test';
import { MockAppService } from '../mockService';

test('desktop migrates legacy drafts without deleting originals and saves independent account drafts', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  let database: any = { accounts: ['A', 'B'].map(id => ({ id, userId: 'local-owner', displayName: id, status: 'UNVERIFIED', connectionType: 'MANUAL_PROFILE' })), groups: [], posts: [{ id: 'old-post', userId: 'local-owner', slotNumber: 1, status: 'DRAFT', content: 'Old content', linkUrl: null, media: [{ id: 'original-image', status: 'READY' }] }], tasks: [], pages: [], collections: [], collectionItems: [], devices: [], orders: [], auditLogs: [] };
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { fbDesktop: { isDesktop: true, loadWorkspace: async () => structuredClone(database), saveWorkspace: async (value: unknown) => { database = structuredClone(value); }, onEvent: () => () => {} } } });
  try {
    const service = new MockAppService(undefined, { desktopMode: true });
    await service.initializeDesktop();
    assert.equal(service.getDatabaseSnapshot().posts.find(post => post.id === 'old-post')?.content, 'Old content');
    service.updateDraftSlot('local-owner', 1, { facebookAccountId: 'A', content: 'A new content', media: [{ id: 'A-image', status: 'READY' } as any] });
    service.updateDraftSlot('local-owner', 1, { facebookAccountId: 'B', content: 'B new content', media: [{ id: 'B-image', status: 'READY' } as any] });
    const reload = new MockAppService(undefined, { desktopMode: true });
    await reload.initializeDesktop();
    const drafts = reload.getDatabaseSnapshot().posts;
    assert.equal(drafts.find(post => post.facebookAccountId === 'A' && post.slotNumber === 1)?.content, 'A new content');
    assert.equal(drafts.find(post => post.facebookAccountId === 'B' && post.slotNumber === 1)?.media[0].id, 'B-image');
    assert.equal(drafts.filter(post => post.facebookAccountId === 'A').length, 10);
    assert.equal(drafts.filter(post => post.facebookAccountId === 'B').length, 10);
    assert.equal(reload.isMediaReferenced('A-image'), true);
    assert.equal(reload.isMediaReferenced('B-image'), true);
    const added = reload.createManualProfile('local-owner', { displayName: 'C' });
    assert.equal(added.ok, true);
    assert.ok(reload.getDatabaseSnapshot().posts.filter(post => post.facebookAccountId === added.data?.id).every(post => post.content === '' && !post.media.length));
  } finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous); else delete (globalThis as any).window;
  }
});
