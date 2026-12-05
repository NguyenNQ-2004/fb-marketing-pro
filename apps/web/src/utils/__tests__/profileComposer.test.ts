import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSavedProfilePlan, composerStorageKey, defaultProfileComposer, readProfileComposer, validateParallelProfiles } from '../profileComposer';
import type { FacebookAccount, FacebookGroup, Post } from '../../types/domain';

const accounts = ['A', 'B'].map(id => ({ id, displayName: id, connectionType: 'MANUAL_PROFILE', status: 'UNVERIFIED' })) as FacebookAccount[];
const posts = ['A', 'B'].map(id => ({ id: `post-${id}`, facebookAccountId: id, slotNumber: 1, content: `${id} content`, linkUrl: null, media: [{ id: `image-${id}`, status: 'READY' }] })) as Post[];
const groups = ['A', 'B'].map(id => ({ id: `group-${id}`, facebookAccountId: id, groupName: id, groupUrl: `https://www.facebook.com/groups/group${id}` })) as FacebookGroup[];

test('profile storage keys and settings remain separate and survive legacy migration', () => {
  assert.notEqual(composerStorageKey('user', 'A'), composerStorageKey('user', 'B'));
  const storage = { getItem: (key: string) => key === composerStorageKey('user') ? JSON.stringify({ selectedDraftIds: ['old'], groupIdsByDraftId: { old: ['group-A'] }, activeSlotNumber: 1 }) : null };
  const settings = readProfileComposer(storage, 'user', 'A', [posts[0]], [{ id: 'old', slotNumber: 1 } as Post]);
  assert.deepEqual(settings.selectedDraftIds, ['post-A']);
  assert.deepEqual(settings.groupIdsByDraftId, { 'post-A': ['group-A'] });
});

test('saved profile plans use exact account posts, images and assigned groups', () => {
  const plans = accounts.map(account => buildSavedProfilePlan(account, posts, groups, { ...defaultProfileComposer(), selectedDraftIds: [`post-${account.id}`], groupIdsByDraftId: { [`post-${account.id}`]: [`group-${account.id}`] } }));
  validateParallelProfiles(plans);
  assert.equal(plans[0].pairs[0].post.media[0].id, 'image-A');
  assert.equal(plans[1].pairs[0].post.media[0].id, 'image-B');
  assert.equal(plans[0].pairs[0].group.id, 'group-A');
  assert.equal(plans[1].pairs[0].group.id, 'group-B');
  assert.throws(() => buildSavedProfilePlan(accounts[0], posts, groups, { ...defaultProfileComposer(), selectedDraftIds: ['post-B'] }), /Chưa tick bài/);
});

test('allows different accounts to select the same group with their own posts', () => {
  const duplicateGroups = groups.map(group => ({ ...group, groupUid: '12345' }));
  const plans = accounts.map(account => buildSavedProfilePlan(account, posts, duplicateGroups, { ...defaultProfileComposer(), selectedDraftIds: [`post-${account.id}`], groupIdsByDraftId: { [`post-${account.id}`]: [`group-${account.id}`] } }));
  assert.doesNotThrow(() => validateParallelProfiles(plans));
  assert.equal(plans[0].pairs[0].post.media[0].id, 'image-A');
  assert.equal(plans[1].pairs[0].post.media[0].id, 'image-B');
});

test('clamps groupsPerBatch between 1 and 10 when reading saved profile settings', () => {
  const storeMax = { getItem: () => JSON.stringify({ groupsPerBatch: 99 }) };
  const storeZero = { getItem: () => JSON.stringify({ groupsPerBatch: 0 }) };
  const storeTen = { getItem: () => JSON.stringify({ groupsPerBatch: 10 }) };
  assert.equal(readProfileComposer(storeMax, 'u', 'A', posts).groupsPerBatch, 10);
  assert.equal(readProfileComposer(storeZero, 'u', 'A', posts).groupsPerBatch, 1);
  assert.equal(readProfileComposer(storeTen, 'u', 'A', posts).groupsPerBatch, 10);
});
