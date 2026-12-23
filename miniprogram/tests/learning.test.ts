import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// learning.ts 运行时 import 的是不带扩展名的 './date'（Taro/webpack 能解析），
// 这里给 Node 的 ESM 解析补一个“补 .ts 后缀”的钩子，方便直接测试源码。
registerHooks({
  resolve(specifier, context, nextResolve) {
    if ((specifier.startsWith('./') || specifier.startsWith('../')) && !/\.[a-z0-9]+$/i.test(specifier)) {
      return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  },
});

const learning = await import('../src/utils/learning.ts');
const date = await import('../src/utils/date.ts');

const { buildSession, bumpActivity, flattenChunks, getStats, getWeakChunks, getWordStatus, rateChunk } = learning;
const { addDays, todayKey } = date;
const TODAY = todayKey();
const TOMORROW = addDays(TODAY, 1);
const YESTERDAY = addDays(TODAY, -1);

type AnyRec = Record<string, any>;

function makeWord(word: string, chunks: string[] = [word]): AnyRec {
  return {
    word,
    phonetic: {},
    chunks: chunks.map((chunk, index) => ({
      chunk,
      core: index === 0,
      cn: '',
      senses: [],
      examples: { simple: {}, normal: {}, advanced: {} },
    })),
  };
}

function settings(overrides: AnyRec = {}): AnyRec {
  return {
    dailyNew: 10,
    dailyReview: 10,
    exampleCount: 2,
    accent: 'uk',
    autoSpeak: false,
    speakRepeatWord: 1,
    speakRepeatChunk: 1,
    ...overrides,
  };
}

function rec(item: AnyRec, overrides: AnyRec = {}): AnyRec {
  return {
    key: item.key,
    word: item.word.word,
    chunk: item.chunk.chunk,
    stage: 1,
    nextReview: TODAY,
    lastReview: TODAY,
    learnedAt: TODAY,
    correct: 0,
    fuzzy: 0,
    wrong: 0,
    updatedAt: 1,
    ...overrides,
  };
}

test('rateChunk: good 阶段 +1 并按间隔排期，不改动入参', () => {
  const item = flattenChunks([makeWord('abandon')])[0];
  const next = rateChunk({}, item, 'good');
  const record = next[item.key];
  assert.equal(record.stage, 1);
  assert.equal(record.nextReview, TOMORROW);
  assert.equal(record.learnedAt, TODAY);
  assert.equal(record.correct, 1);
  assert.equal(typeof record.updatedAt, 'number');
  assert.match(record.revision, /^\d{4}-\d{2}-\d{2}\|\d{16}\|rating:[a-z0-9]{8}$/);

  const again = rateChunk(next, item, 'good');
  assert.equal(again[item.key].stage, 2);
  assert.equal(again[item.key].nextReview, addDays(TODAY, 2));
  assert.equal(again[item.key].correct, 2);
  // 每次评分都是新版本，即使同一毫秒内连续评分也不会复用
  assert.notEqual(again[item.key].revision, record.revision);
  // 旧 map 没被原地修改
  assert.equal(next[item.key].stage, 1);
});

test('rateChunk: again 降级且最低为 0，hard 不降级且至少为 1，good 封顶 6', () => {
  const item = flattenChunks([makeWord('focus')])[0];
  const base = { [item.key]: rec(item, { stage: 3, wrong: 1 }) };

  const again = rateChunk(base, item, 'again')[item.key];
  assert.equal(again.stage, 2);
  assert.equal(again.wrong, 2);
  assert.equal(again.nextReview, addDays(TODAY, 2)); // intervals[stage]
  assert.equal(again.learnedAt, TODAY);

  const zero = rateChunk({ [item.key]: rec(item, { stage: 0 }) }, item, 'again')[item.key];
  assert.equal(zero.stage, 0);

  const hard = rateChunk({ [item.key]: rec(item, { stage: 0 }) }, item, 'hard')[item.key];
  assert.equal(hard.stage, 1);
  assert.equal(hard.fuzzy, 1);

  const top = rateChunk({ [item.key]: rec(item, { stage: 6 }) }, item, 'good')[item.key];
  assert.equal(top.stage, 6);
  assert.equal(top.nextReview, addDays(TODAY, 30));
});

test('getWordStatus: 无记录=未学，部分记录或未全部到 stage4=学习中，全部词块 stage>=4=已掌握', () => {
  const word = makeWord('analyze', ['ana', 'lyze']);
  const items = flattenChunks([word]);
  assert.equal(getWordStatus(word, {}), 'new');
  assert.equal(getWordStatus(word, { [items[0].key]: rec(items[0], { stage: 4 }) }), 'learning');
  assert.equal(
    getWordStatus(word, {
      [items[0].key]: rec(items[0], { stage: 4 }),
      [items[1].key]: rec(items[1], { stage: 3 }),
    }),
    'learning',
  );
  assert.equal(
    getWordStatus(word, {
      [items[0].key]: rec(items[0], { stage: 4 }),
      [items[1].key]: rec(items[1], { stage: 6 }),
    }),
    'mastered',
  );
});

test('buildSession: learn 只取未学词并按 dailyNew 截断，同一天结果确定', () => {
  const words = ['alpha', 'bravo', 'charlie'].map((w) => makeWord(w));
  const first = buildSession('learn', words, {}, settings({ dailyNew: 2 }) as any);
  assert.equal(first.length, 2);
  const second = buildSession('learn', words, {}, settings({ dailyNew: 2 }) as any);
  assert.deepEqual(first.map((i: AnyRec) => i.key), second.map((i: AnyRec) => i.key));

  const oneLearned = { [flattenChunks([words[0]])[0].key]: rec(flattenChunks([words[0]])[0], { stage: 1 }) };
  const third = buildSession('learn', words, oneLearned, settings({ dailyNew: 10 }) as any);
  assert.equal(third.length, 2);
  assert.ok(!third.some((i: AnyRec) => i.word.word === 'alpha'));
});

test('buildSession: review 优先取到期词块并按 nextReview 升序，截断到 dailyReview；已掌握也是到期词块', () => {
  const items = flattenChunks(['a', 'b', 'c'].map((w) => makeWord(w)));
  const progress: AnyRec = {
    [items[0].key]: rec(items[0], { nextReview: TOMORROW }),
    [items[1].key]: rec(items[1], { nextReview: YESTERDAY, stage: 4 }),
    [items[2].key]: rec(items[2], { nextReview: TODAY }),
  };
  const review = buildSession('review', ['a', 'b', 'c'].map((w) => makeWord(w)), progress, settings({ dailyReview: 2 }) as any);
  assert.equal(review.length, 2);
  assert.equal(review[0].word.word, 'b'); // 最早到期，且 stage=4 的已掌握词块仍参与保持性复习
  assert.equal(review[1].word.word, 'c');
});

test('buildSession: 没有到期词块时，review 回退到“今天刚学且只巩固过一次以内”的词块', () => {
  const words = ['a', 'b', 'c'].map((w) => makeWord(w));
  const items = flattenChunks(words);
  const progress: AnyRec = {
    [items[0].key]: rec(items[0], { nextReview: TOMORROW, learnedAt: TODAY, correct: 0 }),
    [items[1].key]: rec(items[1], { nextReview: TOMORROW, learnedAt: TODAY, correct: 3 }), // 已多次巩固，不进当天回退池
    [items[2].key]: rec(items[2], { nextReview: TOMORROW, learnedAt: YESTERDAY, correct: 0 }),
  };
  const review = buildSession('review', words, progress, settings({ dailyReview: 10 }) as any);
  assert.deepEqual(review.map((i: AnyRec) => i.word.word), ['a']);
});

test('buildSession: mix 交替穿插复习与新词，weak 只取薄弱词块', () => {
  const words = ['a', 'b', 'c'].map((w) => makeWord(w));
  const items = flattenChunks(words);
  const progress: AnyRec = {
    [items[0].key]: rec(items[0], { nextReview: TODAY, stage: 2, wrong: 2 }),
    [items[1].key]: rec(items[1], { nextReview: TOMORROW, stage: 2, fuzzy: 1 }),
  };
  const mix = buildSession('mix', words, progress, settings({ dailyReview: 5, dailyNew: 5 }) as any);
  assert.equal(mix[0].word.word, 'a'); // 复习在前
  assert.ok(mix.some((i: AnyRec) => i.word.word === 'c')); // 新词也进来
  assert.ok(!mix.some((i: AnyRec) => i.word.word === 'b' && i.key === items[1].key)); // b 已学、未到期不是新词

  const weak = buildSession('weak', words, progress, settings({ dailyReview: 5 }) as any);
  assert.deepEqual(weak.map((i: AnyRec) => i.word.word), ['a', 'b']); // wrong 多的排前面
});

test('getWeakChunks: 只取 stage<4 且 wrong/fuzzy>0 的词块，wrong 多者优先', () => {
  const words = ['a', 'b', 'c', 'd'].map((w) => makeWord(w));
  const items = flattenChunks(words);
  const progress: AnyRec = {
    [items[0].key]: rec(items[0], { stage: 4, wrong: 9 }),
    [items[1].key]: rec(items[1], { stage: 2, fuzzy: 1 }),
    [items[2].key]: rec(items[2], { stage: 2, wrong: 2 }),
    [items[3].key]: rec(items[3], { stage: 1 }),
  };
  const weak = getWeakChunks(words, progress);
  assert.deepEqual(weak.map((i: AnyRec) => i.word.word), ['c', 'b']);
});

test('getStats: 词块口径统计 + 连续天数（今天/昨天起算）', () => {
  const words = ['a', 'b', 'c'].map((w) => makeWord(w));
  const items = flattenChunks(words);
  const progress: AnyRec = {
    [items[0].key]: rec(items[0], { stage: 4, nextReview: TOMORROW }),
    [items[1].key]: rec(items[1], { stage: 2, nextReview: TOMORROW }),
  };
  const stats = getStats(words, progress, { [TODAY]: 2, [YESTERDAY]: 3 });
  assert.equal(stats.totalChunks, 3);
  assert.equal(stats.learnedChunks, 2);
  assert.equal(stats.masteredChunks, 1); // 词块口径：a 的单个词块 stage>=4（页面标签已写“已掌握词块”）
  assert.equal(stats.newChunks, 1);
  assert.equal(stats.dueChunks, 0);
  assert.equal(stats.weakChunks, 0);
  assert.equal(stats.streak, 2);
  assert.equal(stats.activity7.length, 7);
  assert.equal(stats.activity7[6].date, TODAY);
  assert.equal(stats.activity7[6].count, 2);

  // 今天还没学，但昨天学过：连续天数不断
  assert.equal(getStats(words, progress, { [YESTERDAY]: 1 }).streak, 1);
  // 中断两天以上：归零
  assert.equal(getStats(words, progress, { [addDays(TODAY, -2)]: 1 }).streak, 0);
});

test('bumpActivity: 同一天累加、不改动入参', () => {
  const before = { [TODAY]: 1 };
  const after = bumpActivity(before, TODAY);
  assert.equal(after[TODAY], 2);
  assert.equal(before[TODAY], 1);
});
