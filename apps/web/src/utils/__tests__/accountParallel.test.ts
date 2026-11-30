import assert from 'node:assert/strict';
import test from 'node:test';
import { buildParallelAccountPlan, parallelPreview } from '../accountParallel';
import type { FacebookAccount, FacebookGroup, Post } from '../../types/domain';

const accounts = ['A', 'B'].map(id => ({ id, displayName: id, connectionType: 'MANUAL_PROFILE', status: 'UNVERIFIED' })) as FacebookAccount[];
const groups = ['A', 'B'].flatMap((account, index) => [1, 2].map(number => ({ id: `${account}${number}`, facebookAccountId: account, groupName: `${account} group ${number}`, groupUrl: `https://www.facebook.com/groups/${index + 1}${number}`, groupUid: `${index + 1}${number}` }))) as FacebookGroup[];
const posts = ['A', 'B'].map(id => ({ id: `post-${id}`, content: `${id} content`, linkUrl: null, media: [{ id: `image-${id}`, status: 'READY', originalName: `${id}.jpg` }] })) as Post[];

test('keeps each account paired with its own groups, content and images', () => {
  const plan = buildParallelAccountPlan({ A: ['A1', 'A2'], B: ['B1'] }, accounts, groups, posts, { A: ['post-A'], B: ['post-B'] });
  assert.equal(plan[0].pairs[0].post.content, 'A content');
  assert.equal(plan[0].pairs[0].post.media[0].id, 'image-A');
  assert.equal(plan[1].pairs[0].post.content, 'B content');
  assert.equal(plan[1].pairs[0].post.media[0].id, 'image-B');
  assert.deepEqual(parallelPreview(plan).map(row => row.pair.group.id), ['A1', 'B1', 'A2']);
});

test('requires an explicit post choice for every account', () => {
  assert.throws(() => buildParallelAccountPlan({ A: ['A1'], B: ['B1'] }, accounts, groups, posts, { A: ['post-A'] }), /Chọn bài viết riêng cho B/);
});

test('rejects another account’s groups and duplicate groups across accounts', () => {
  assert.throws(() => buildParallelAccountPlan({ A: ['B1'], B: ['B2'] }, accounts, groups, posts, { A: ['post-A'], B: ['post-B'] }), /Nhóm không thuộc/);
  const duplicates = groups.map(group => group.id === 'B1' ? { ...group, groupUid: '11' } : group);
  assert.throws(() => buildParallelAccountPlan({ A: ['A1'], B: ['B1'] }, accounts, duplicates, posts, { A: ['post-A'], B: ['post-B'] }), /Một nhóm chỉ được chọn một lần/);
});
