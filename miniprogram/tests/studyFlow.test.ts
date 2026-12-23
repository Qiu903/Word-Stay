import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveStudyNext } from '../src/utils/studyFlow.ts';

test('最后一张已作答（选择题或已评分）时进入结算', () => {
  assert.equal(resolveStudyNext(2, 3, true), 'finish');
  assert.equal(resolveStudyNext(0, 1, true), 'finish');
});

test('最后一张尚未作答时不能跳过，也不会误结算', () => {
  assert.equal(resolveStudyNext(2, 3, false), 'blocked');
  assert.equal(resolveStudyNext(0, 1, false), 'blocked');
});

test('非最后一张已作答或未作答都可以前进', () => {
  assert.equal(resolveStudyNext(0, 3, true), 'advance');
  assert.equal(resolveStudyNext(0, 3, false), 'advance');
});
