import React, { useMemo, useRef, useState } from 'react';
import { Image, Input, Text, View } from '@tarojs/components';
import Taro, { useDidShow } from '@tarojs/taro';
import classnames from 'classnames';
import { useWords } from '@/context/words';
import { getCoreChunk } from '@/utils/learning';
import { loadNotebook, removeNotebookWord, updateNotebookLookups, updateNotebookWord } from '@/utils/notebook';
import type { NotebookWord } from '@/utils/notebook';
import { lookupWords } from '@/utils/ocrLookup';
import type { Word } from '@/types/word';
import editIcon from '@/assets/icons/edit.png';
import styles from './index.module.scss';

function formatDate(timestamp: number): string {
  const date = new Date(timestamp);
  const pad = (value: number) => (value < 10 ? `0${value}` : `${value}`);
  return `${date.getMonth() + 1}/${date.getDate()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

// 生词卡不做虚拟列表：一次先渲染一页，点「加载更多」再追加，
// 避免卡片越攒越多时首次进入/每次显示都同步渲染全部节点。
const CARDS_PAGE_SIZE = 20;

const NotebookPage: React.FC = () => {
  const { words } = useWords();
  const libraryMap = useMemo(() => {
    const map = new Map<string, Word>();
    words.forEach((word) => map.set(word.word.toLowerCase(), word));
    return map;
  }, [words]);

  const [items, setItems] = useState<NotebookWord[]>(() => loadNotebook());
  const [limit, setLimit] = useState(CARDS_PAGE_SIZE);
  const [editingId, setEditingId] = useState('');
  const [draft, setDraft] = useState('');
  // 每批发起的词典查询带一个代号：迟到的旧响应不能覆盖新的生词本内容
  const lookupRunRef = useRef(0);

  // 对还没有词典信息的生词卡（含历史保存的卡片）异步补全释义与拼写校验
  const lookupAndApply = (words: string[]) => {
    const runId = ++lookupRunRef.current;
    lookupWords(words)
      .then(({ items: map }) => {
        if (runId !== lookupRunRef.current) {
          return;
        }
        const keys = Object.keys(map);
        if (!keys.length) {
          // 查询失败不会写缓存，卡片保持“待补全”，下次进入生词本会再试
          return;
        }
        const updates: Record<string, { phonetic?: string; translation?: string; valid?: boolean }> = {};
        keys.forEach((key) => {
          updates[key] = {
            phonetic: map[key].phonetic || undefined,
            translation: map[key].translation || undefined,
            valid: map[key].valid,
          };
        });
        setItems(updateNotebookLookups(updates));
      })
      .catch(() => undefined);
  };

  useDidShow(() => {
    const loaded = loadNotebook();
    setItems(loaded);
    setLimit(CARDS_PAGE_SIZE);
    const missing = loaded
      .filter((item) => item.translation === undefined && item.valid === undefined)
      .map((item) => item.word);
    if (missing.length) {
      lookupAndApply(missing);
    } else {
      // 本次显示没有待补全项：让此前仍在飞行的查询结果失效
      lookupRunRef.current += 1;
    }
  });

  const startEdit = (item: NotebookWord) => {
    setEditingId(item.id);
    setDraft(item.word);
  };

  const cancelEdit = () => {
    setEditingId('');
    setDraft('');
  };

  const saveEdit = (id: string) => {
    const next = draft.trim();
    if (!next) {
      Taro.showToast({ title: '单词不能为空', icon: 'none' });
      return;
    }
    const { items: updated, saved } = updateNotebookWord(id, next);
    if (!saved) {
      return;
    }
    setItems(updated);
    const changed = updated.find((item) => item.id === id);
    if (changed && changed.translation === undefined && changed.valid === undefined) {
      // 修改后的词清掉了旧释义：立刻重新查一次，而不是等下次进入页面
      lookupAndApply([changed.word]);
    } else {
      lookupRunRef.current += 1;
    }
    cancelEdit();
    Taro.showToast({ title: '已修改', icon: 'none' });
  };

  const handleRemove = (item: NotebookWord) => {
    Taro.showModal({
      title: '移出生词本',
      content: `确定移除「${item.word}」吗？`,
      confirmText: '移除',
      confirmColor: '#a23b2e',
    })
      .then((result) => {
        if (!result.confirm) {
          return;
        }
        const { items: nextItems, saved } = removeNotebookWord(item.id);
        if (!saved) {
          return;
        }
        setItems(nextItems);
        if (editingId === item.id) {
          cancelEdit();
        }
        Taro.showToast({ title: '已移除', icon: 'none' });
      })
      .catch((error) => console.error('[Notebook] 移除失败', error));
  };

  const goScan = () => {
    const pages = Taro.getCurrentPages();
    if (pages.length > 1) {
      Taro.navigateBack();
    } else {
      Taro.navigateTo({ url: '/pages/scan/index' });
    }
  };

  const openDetail = (word: string) => {
    Taro.navigateTo({ url: `/pages/detail/index?word=${encodeURIComponent(word)}` });
  };

  const visibleItems = items.slice(0, limit);

  return (
    <View className={styles.page}>
      <View className={styles.masthead}>
        <Text className={styles.brand}>生词本</Text>
        <View className={styles.mastRule} />
        <Text className={styles.mastLabel}>Notebook</Text>
      </View>

      <View className={styles.head}>
        <Text className={styles.title}>手写生词卡</Text>
        <Text className={styles.subtitle}>
          {items.length
            ? `共 ${items.length} 张卡片 · 来自拍照识词，可随时修改或移除`
            : '拍照识词保存下来的单词和词组会出现在这里'}
        </Text>
      </View>

      {items.length === 0 ? (
        <View className={styles.empty}>
          <Image className={styles.emptyIcon} src={editIcon} mode="aspectFit" />
          <Text className={styles.emptyTitle}>还没有生词卡</Text>
          <Text className={styles.emptyText}>
            在拍照识词里上传手写单词本照片，校对识别结果后保存，就会生成一张张可编辑的生词卡。
          </Text>
          <View className={styles.emptyBtn} onClick={goScan}>
            <Text className={styles.emptyBtnText}>去拍照识词</Text>
          </View>
        </View>
      ) : (
        <View className={styles.list}>
          {visibleItems.map((item) => {
            const editing = editingId === item.id;
            const isPhrase = /\s/.test(item.word);
            const entry = !isPhrase ? libraryMap.get(item.word.toLowerCase()) : undefined;
            const core = entry ? getCoreChunk(entry) : undefined;
            return (
              <View key={item.id} className={styles.card}>
                {editing ? (
                  <View className={styles.editRow}>
                    <Input
                      className={styles.editInput}
                      value={draft}
                      maxlength={60}
                      focus
                      placeholder="输入单词或词组"
                      placeholderClass={styles.inputPlaceholder}
                      onInput={(event) => setDraft(event.detail.value)}
                    />
                    <View className={styles.saveMini} onClick={() => saveEdit(item.id)}>
                      <Text className={styles.saveMiniText}>保存</Text>
                    </View>
                    <View className={styles.cancelMini} onClick={cancelEdit}>
                      <Text className={styles.cancelMiniText}>取消</Text>
                    </View>
                  </View>
                ) : (
                  <View className={styles.cardTop}>
                    <Text className={styles.word}>{item.word}</Text>
                    <View className={styles.cardActions}>
                      <View className={styles.miniBtn} onClick={() => startEdit(item)}>
                        <Text className={styles.miniText}>修改</Text>
                      </View>
                      <View
                        className={classnames(styles.miniBtn, styles.dangerBtn)}
                        onClick={() => handleRemove(item)}
                      >
                        <Text className={classnames(styles.miniText, styles.dangerText)}>移除</Text>
                      </View>
                    </View>
                  </View>
                )}

                <View className={styles.metaRow}>
                  {entry ? (
                    <>
                      <Text className={styles.tagLib}>词库已收录</Text>
                      {entry.phonetic?.uk && (
                        <Text className={styles.phonetic}>{entry.phonetic.uk}</Text>
                      )}
                    </>
                  ) : (
                    <>
                      <Text className={item.valid === false ? styles.tagWarn : styles.tagOut}>
                        {isPhrase
                          ? '词组卡片'
                          : item.valid === false
                            ? '疑似拼写错误'
                            : item.valid
                              ? '真实单词 · 词库未收录'
                              : '词库未收录'}
                      </Text>
                      {item.phonetic && (
                        <Text className={styles.phonetic}>/{item.phonetic}/</Text>
                      )}
                    </>
                  )}
                  {item.raw && item.raw !== item.word && (
                    <Text className={styles.rawText}>原识别 {item.raw}</Text>
                  )}
                </View>

                {entry && core ? (
                  <>
                    <Text className={styles.chunkLine}>
                      <Text className={styles.chunk}>{core.chunk}</Text>
                      <Text className={styles.chunkCn}> · {core.cn}</Text>
                    </Text>
                    {entry.senses[0] && (
                      <Text className={styles.senseLine}>
                        {entry.senses[0].pos} {entry.senses[0].cn}
                      </Text>
                    )}
                  </>
                ) : (
                  <>
                    {item.translation && (
                      <Text className={styles.dictLine}>词典释义：{item.translation}</Text>
                    )}
                    <Text className={styles.outHint}>
                      {item.valid === false
                        ? '英文词典里没有找到这个词，可能是拼写有误，点「修改」校对一下。'
                        : item.translation
                          ? '该词暂未收录进词块随身记词库，已附上词典释义供参考，可点「修改」继续校对。'
                          : isPhrase
                            ? '已作为词组卡片保存，可点「修改」继续校对拼写。'
                            : '当前词库没有收录这个词，已作为生词卡保留，可点「修改」继续校对。'}
                    </Text>
                  </>
                )}

                <View className={styles.cardFoot}>
                  <Text className={styles.dateText}>{formatDate(item.createdAt)}</Text>
                  {entry && (
                    <Text className={styles.detailLink} onClick={() => openDetail(entry.word)}>
                      查看词卡 ›
                    </Text>
                  )}
                </View>
              </View>
            );
          })}
          {visibleItems.length < items.length && (
            <View className={styles.loadMoreCards} onClick={() => setLimit(limit + CARDS_PAGE_SIZE)}>
              <Text className={styles.loadMoreCardsText}>
                加载更多（已显示 {visibleItems.length} / {items.length} 张）
              </Text>
            </View>
          )}
          <View className={styles.moreEntry} onClick={goScan}>
            <Text className={styles.moreEntryText}>继续拍照识词</Text>
          </View>
        </View>
      )}
    </View>
  );
};

export default NotebookPage;
