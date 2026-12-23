import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TOMBSTONE_TTL_MS,
  mergeActivityStates,
  mergeChunkRecords,
  mergeFavoriteStates,
  mergeNotebookStates,
  mergeProgressStates,
  mergeTombstones,
  normalizeNotebookItem,
  pruneTombstones,
  toTombstones,
} from '../src/utils/syncMerge.ts';

function chunk(overrides: Record<string, unknown> = {}) {
  return {
    key: 'abandon::abandon',
    word: 'abandon',
    chunk: 'abandon',
    stage: 1,
    nextReview: '2026-12-21',
    lastReview: '2026-12-20',
    learnedAt: '2026-12-01',
    correct: 1,
    fuzzy: 0,
    wrong: 0,
    updatedAt: 1000,
    ...overrides,
  };
}

function favorite(overrides: Record<string, unknown> = {}) {
  return {
    key: 'abandon::abandon',
    word: 'abandon',
    chunk: 'abandon',
    cn: '放弃',
    addedAt: 1000,
    ...overrides,
  };
}

function notebook(overrides: Record<string, unknown> = {}) {
  return {
    id: 'nb_1',
    word: 'abandon',
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  };
}

test('mergeChunkRecords：两个方向的合并结果一致且幂等', () => {
  const localRecord = chunk({ updatedAt: 2000, stage: 2, correct: 3, wrong: 1, lastReview: '2026-12-20' });
  const remoteRecord = chunk({ updatedAt: 1000, stage: 3, correct: 1, fuzzy: 2, lastReview: '2026-12-19' });

  const forward = mergeChunkRecords(localRecord, remoteRecord);
  const backward = mergeChunkRecords(remoteRecord, localRecord);
  assert.deepEqual(forward, backward);
  assert.deepEqual(mergeChunkRecords(forward, remoteRecord), forward);

  // 排期取最近更新的那份（stage 2），三项计数取两侧最大值，不整条覆盖
  assert.equal(forward?.stage, 2);
  assert.equal(forward?.correct, 3);
  assert.equal(forward?.fuzzy, 2);
  assert.equal(forward?.wrong, 1);
  assert.equal(forward?.updatedAt, 2000);
});

test('mergeChunkRecords：旧版本没有 updatedAt 时也能按 lastReview / 下一次复习等稳定决胜', () => {
  const older = chunk({ updatedAt: undefined, lastReview: '2026-12-18', stage: 1, correct: 5 });
  const newer = chunk({ updatedAt: undefined, lastReview: '2026-12-19', stage: 2, correct: 1 });

  const merged = mergeChunkRecords(older, newer);
  assert.deepEqual(merged, mergeChunkRecords(newer, older));
  assert.equal(merged?.stage, 2);
  assert.equal(merged?.correct, 5);
  assert.equal(merged?.updatedAt, undefined);
});

test('mergeChunkRecords：缺省一侧直接返回另一侧', () => {
  const record = chunk();
  assert.deepEqual(mergeChunkRecords(undefined, record), record);
  assert.deepEqual(mergeChunkRecords(record, undefined), record);
  assert.equal(mergeChunkRecords(undefined, undefined), undefined);
});

test('mergeChunkRecords：计数与 updatedAt 的合并结果不能反过来改变选主（结合律回归）', () => {
  // 审查时的反例：旧实现中 merge(merge(a,b),c).stage=3，而 merge(a,merge(b,c)).stage=2
  const a = chunk({ lastReview: '2026-12-18', updatedAt: 1005, stage: 3, correct: 2, fuzzy: 2, wrong: 1 });
  const b = chunk({ lastReview: '2026-12-12', updatedAt: 1267, stage: 5, correct: 3, fuzzy: 2, wrong: 0 });
  const c = chunk({ lastReview: '2026-12-18', updatedAt: 1057, stage: 2, correct: 3, fuzzy: 0, wrong: 1 });

  const left = mergeChunkRecords(mergeChunkRecords(a, b), c);
  const right = mergeChunkRecords(a, mergeChunkRecords(b, c));
  assert.deepEqual(left, right);
  assert.equal(left?.stage, 2);
  assert.equal(left?.correct, 3);
  assert.equal(left?.fuzzy, 2);
  assert.equal(left?.wrong, 1);
  // 合并后的结果再与任一输入合并都不应变化
  assert.deepEqual(mergeChunkRecords(left, a), left);
  assert.deepEqual(mergeChunkRecords(left, b), left);
  assert.deepEqual(mergeChunkRecords(left, c), left);
});

test('mergeChunkRecords：带 revision 的新记录按版本选主并从胜者保留排期', () => {
  const older = chunk({ revision: '2026-12-18|0000000000002000|rating:aaaa0000', updatedAt: 2000, stage: 5, correct: 9 });
  const newer = chunk({ revision: '2026-12-18|0000000000009000|rating:zzzz0000', updatedAt: 9000, stage: 2, correct: 1 });
  const merged = mergeChunkRecords(older, newer);
  assert.equal(merged?.stage, 2);
  assert.equal(merged?.nextReview, newer.nextReview);
  assert.equal(merged?.revision, newer.revision);
  assert.equal(merged?.correct, 9);
  assert.equal(merged?.updatedAt, 9000);
  // 合并后的 revision 不因计数/updatedAt 改写，反向与再合并都一致
  assert.deepEqual(merged, mergeChunkRecords(newer, older));
  assert.deepEqual(mergeChunkRecords(merged, older), merged);
});

test('mergeChunkRecords：随机三路输入均满足交换律与结合律（可交换半格性质）', () => {
  let seed = 20261223;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  const int = (max: number) => Math.floor(random() * max);
  const pick = <T,>(items: T[]): T => items[int(items.length)];
  const dates = ['2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19'];

  for (let round = 0; round < 300; round += 1) {
    const make = () => {
      const reviewed = pick(dates);
      return chunk({
        lastReview: reviewed,
        nextReview: pick(dates),
        learnedAt: pick(dates),
        updatedAt: [1000, 1005, 1057, 1267, 2000][int(5)],
        stage: int(7),
        correct: int(4),
        fuzzy: int(3),
        wrong: int(3),
        ...(random() < 0.5 ? { revision: `${reviewed}|${String(int(5000)).padStart(16, '0')}|rating:${int(99999999).toString(36).padEnd(8, '0')}` } : {}),
      });
    };
    const a = make();
    const b = make();
    const c = make();
    const left = mergeChunkRecords(mergeChunkRecords(a, b), c);
    const right = mergeChunkRecords(a, mergeChunkRecords(b, c));
    assert.deepEqual(left, right);
    assert.deepEqual(left, mergeChunkRecords(mergeChunkRecords(a, c), b));
    assert.deepEqual(left, mergeChunkRecords(left, c));
  }
});

test('mergeProgressStates：只合并差异记录并正确报告 changed', () => {
  const shared = chunk();
  const onlyLocal = chunk({ key: 'local::x', word: 'local', chunk: 'x' });
  const local = { [shared.key]: shared, [onlyLocal.key]: onlyLocal };
  const remote = {
    [shared.key]: chunk({ correct: 9 }),
    'remote::y': chunk({ key: 'remote::y', word: 'remote', chunk: 'y' }),
  };

  const result = mergeProgressStates(local, remote);
  assert.equal(result.changed, true);
  assert.equal(result.merged[shared.key].correct, 9);
  assert.ok(result.merged[onlyLocal.key]);
  assert.ok(result.merged['remote::y']);

  // 再合并一遍应当无变化
  const again = mergeProgressStates(result.merged, remote);
  assert.equal(again.changed, false);

  // 反向合并得到同一份数据（除对象键顺序）
  const reverse = mergeProgressStates(remote, local);
  assert.deepEqual(
    Object.keys(reverse.merged).sort().map((key) => [key, reverse.merged[key]]),
    Object.keys(result.merged).sort().map((key) => [key, result.merged[key]]),
  );
});

test('mergeActivityStates：同一天取最大值，反向一致', () => {
  const local = { '2026-12-19': 3, '2026-12-20': 5 };
  const remote = { '2026-12-18': 1, '2026-12-20': 2 };
  const result = mergeActivityStates(local, remote);
  assert.deepEqual(result.merged, { '2026-12-18': 1, '2026-12-19': 3, '2026-12-20': 5 });
  assert.equal(result.changed, true);
  assert.deepEqual(mergeActivityStates(remote, local).merged, result.merged);
  assert.equal(mergeActivityStates(result.merged, remote).changed, false);
});

test('mergeFavoriteStates：取消收藏的墓碑不会被旧设备并回来', () => {
  const item = favorite();
  // 设备 A 收藏了，设备 B 没有；随后设备 A 取消收藏并留下墓碑
  const afterDelete = mergeFavoriteStates([], [], { [item.key]: 5000 }, {});
  assert.deepEqual(afterDelete.merged, []);
  assert.deepEqual(afterDelete.tombstones, { [item.key]: 5000 });

  // 旧设备（仍带着这条收藏，且没有墓碑）合并时不应复活
  const stale = mergeFavoriteStates([item], [], {}, {});
  assert.equal(stale.merged.length, 1);
  const mergedWithStale = mergeFavoriteStates(
    stale.merged,
    [],
    stale.tombstones,
    { [item.key]: 5000 },
  );
  assert.deepEqual(mergedWithStale.merged, []);
  assert.deepEqual(mergedWithStale.tombstones, { [item.key]: 5000 });
  assert.equal(mergedWithStale.changed, true);
});

test('mergeFavoriteStates：删除后重新收藏（addedAt 更新）会胜出并清掉旧墓碑', () => {
  const item = favorite({ addedAt: 6000 });
  const result = mergeFavoriteStates([], [item], { [item.key]: 5000 }, {});
  assert.deepEqual(result.merged, [item]);
  assert.deepEqual(result.tombstones, {});
  assert.equal(result.changed, true);
  assert.equal(result.tombstonesChanged, true);
});

test('mergeFavoriteStates：并集、去重、排序且与合并方向无关', () => {
  const first = favorite({ key: 'a::a', addedAt: 300, word: 'a', chunk: 'a', cn: '甲' });
  const second = favorite({ key: 'b::b', addedAt: 200, word: 'b', chunk: 'b', cn: '乙' });
  const duplicate = favorite({ key: 'a::a', addedAt: 300, word: 'a', chunk: 'a', cn: '甲' });

  const left = mergeFavoriteStates([first], [second, duplicate], {}, {});
  const right = mergeFavoriteStates([second, duplicate], [first], {}, {});
  assert.deepEqual(left.merged.map((item) => item.key), ['a::a', 'b::b']);
  assert.deepEqual(left.merged, right.merged);
  // 两侧本地都缺少对方的数据，所以都报告有变化；合并结果再合并一次应无变化
  assert.equal(left.changed, true);
  assert.equal(right.changed, true);
  assert.equal(mergeFavoriteStates(left.merged, [second, duplicate], {}, {}).changed, false);
});

test('mergeNotebookStates：同 id 取 updatedAt 较新的一份，并保留删除墓碑', () => {
  const older = notebook({ word: 'abandon', updatedAt: 1000 });
  const newer = notebook({ word: 'abandoned', updatedAt: 2000 });

  const result = mergeNotebookStates([older], [newer], {}, {});
  assert.equal(result.merged.length, 1);
  assert.equal(result.merged[0].word, 'abandoned');
  assert.equal(result.changed, true);

  const reverse = mergeNotebookStates([newer], [older], {}, {});
  assert.deepEqual(reverse.merged, result.merged);

  // 删除：远端墓碑时间晚于 updatedAt → 删除生效
  const deleted = mergeNotebookStates(result.merged, [], {}, { nb_1: 3000 });
  assert.deepEqual(deleted.merged, []);
  assert.equal(deleted.changed, true);
  assert.deepEqual(deleted.tombstones, { nb_1: 3000 });

  // 旧设备再把这个 id 的旧版本带回来，不应复活
  const revivedAttempt = mergeNotebookStates([], [older], deleted.tombstones, {});
  assert.deepEqual(revivedAttempt.merged, []);
  assert.deepEqual(revivedAttempt.tombstones, { nb_1: 3000 });
});

test('mergeNotebookStates：删除后以更晚的 updatedAt 重新添加会胜出', () => {
  const readded = notebook({ updatedAt: 9000, word: 'again' });
  const result = mergeNotebookStates([], [readded], { nb_1: 3000 }, {});
  assert.deepEqual(result.merged, [normalizeNotebookItem(readded)]);
  assert.deepEqual(result.tombstones, {});
});

test('mergeNotebookStates：无序输入得到同样的输出顺序', () => {
  const a = notebook({ id: 'nb_a', createdAt: 100 });
  const b = notebook({ id: 'nb_b', createdAt: 200 });
  const c = notebook({ id: 'nb_c', createdAt: 200, word: 'other' });
  const first = mergeNotebookStates([a, b], [c], {}, {});
  const second = mergeNotebookStates([c], [b, a], {}, {});
  const third = mergeNotebookStates([b], [a, c], {}, {});
  assert.deepEqual(first.merged.map((item) => item.id), ['nb_b', 'nb_c', 'nb_a']);
  assert.deepEqual(first.merged, second.merged);
  assert.deepEqual(first.merged, third.merged);
});

test('normalizeNotebookItem：丢弃缺少 id 或单词的脏数据并补全字段', () => {
  assert.equal(normalizeNotebookItem(null), null);
  assert.equal(normalizeNotebookItem({ id: '', word: 'x' }), null);
  assert.equal(normalizeNotebookItem({ id: 'a', word: '   ' }), null);

  const normalized = normalizeNotebookItem({
    id: 'nb_1',
    word: ' abandon ',
    raw: 'abandon',
    corrected: 1,
    confidence: 0.9,
    phonetic: '',
    translation: '放弃',
    valid: true,
    createdAt: 0,
    updatedAt: 500,
  });
  assert.ok(normalized);
  assert.equal(normalized?.word, 'abandon');
  assert.equal(normalized?.corrected, true);
  assert.equal(normalized?.phonetic, undefined);
  assert.equal(normalized?.translation, '放弃');
  assert.equal(normalized?.createdAt, 500);
});

test('墓碑工具：toTombstones 过滤脏值，merge 取较新，prune 清理过期', () => {
  assert.deepEqual(toTombstones(null), {});
  assert.deepEqual(toTombstones(['x']), {});
  assert.deepEqual(toTombstones({ a: 5, b: '7', c: -1, d: 'bad', '': 9 }), { a: 5, b: 7 });
  assert.deepEqual(mergeTombstones({ a: 5 }, { a: 3, b: 4 }), { a: 5, b: 4 });
  const now = 1_000_000_000;
  const pruned = pruneTombstones({ fresh: now - 10, edge: now - TOMBSTONE_TTL_MS, old: now - TOMBSTONE_TTL_MS - 1 }, now);
  assert.deepEqual(pruned, { fresh: now - 10, edge: now - TOMBSTONE_TTL_MS });
});
