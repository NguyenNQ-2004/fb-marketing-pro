import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { hasSpintax, resolveSpintax, shuffleArray } from '@fb-marketing-pro/shared';

describe('spintax and anti-spam utilities', () => {
  test('resolves single and nested spintax blocks and preserves plain braces', () => {
    assert.equal(resolveSpintax('{Xin chào|Chào cả nhà}', () => 0), 'Xin chào');
    assert.equal(resolveSpintax('{Xin chào|Chào cả nhà}', () => 0.99), 'Chào cả nhà');
    assert.equal(resolveSpintax('Không có {nhãn} spin', () => 0.5), 'Không có {nhãn} spin');
    assert.equal(
      resolveSpintax('{A|{B|C}} hôm nay', () => 0.99),
      'C hôm nay'
    );
    assert.equal(hasSpintax('Hôm nay {nóng|mát} quá'), true);
    assert.equal(hasSpintax('Chỉ có {1 lựa chọn}'), false);
  });

  test('shuffleArray returns permutation without mutating original array', () => {
    const original = [1, 2, 3, 4, 5];
    const shuffled = shuffleArray(original, () => 0);
    assert.deepEqual(original, [1, 2, 3, 4, 5]);
    assert.equal(shuffled.length, original.length);
    assert.deepEqual([...shuffled].sort((a, b) => a - b), original);
  });
});
