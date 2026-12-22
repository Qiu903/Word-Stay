import test from 'node:test';
import assert from 'node:assert/strict';
import { compareVersion } from '../src/utils/version.ts';

test('compareVersion：按数字段比较同一日期的递增版本', () => {
  assert.equal(compareVersion('2026-12-13-10', '2026-12-13-2'), 1);
  assert.equal(compareVersion('2026-12-13-2', '2026-12-13-10'), -1);
  assert.equal(compareVersion('2026-12-13', '2026-12-13-1'), -1);
  assert.equal(compareVersion('2026-12-14', '2026-12-13-10'), 1);
  assert.equal(compareVersion('2026-12-13-2', '2026-12-13-2'), 0);
  assert.equal(compareVersion('2026-1-9', '2026-01-09'), 0);
});
