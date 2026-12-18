import React, { useMemo, useState } from 'react';
import { Image, Input, Text, View } from '@tarojs/components';
import Taro, { useDidShow } from '@tarojs/taro';
import classnames from 'classnames';
import { useWords } from '@/context/words';
import { getCoreChunk } from '@/utils/learning';
import { loadNotebook, removeNotebookWord, updateNotebookWord } from '@/utils/notebook';
import type { NotebookWord } from '@/utils/notebook';
import type { Word } from '@/types/word';
import editIcon from '@/assets/icons/edit.png';
import styles from './index.module.scss';

function formatDate(timestamp: number): string {
  const date = new Date(timestamp);
  const pad = (value: number) => (value < 10 ? `0${value}` : `${value}`);
  return `${date.getMonth() + 1}/${date.getDate()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const NotebookPage: React.FC = () => {
  const { words } = useWords();
  const libraryMap = useMemo(() => {
    const map = new Map<string, Word>();
    words.forEach((word) => map.set(word.word.toLowerCase(), word));
    return map;
  }, [words]);

  const [items, setItems] = useState<NotebookWord[]>(() => loadNotebook());
  const [editingId, setEditingId] = useState('');
  const [draft, setDraft] = useState('');

  useDidShow(() => {
    setItems(loadNotebook());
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
    setItems(updateNotebookWord(id, next));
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
        setItems(removeNotebookWord(item.id));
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
          {items.map((item) => {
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
                      {entry.phonetic.uk && (
                        <Text className={styles.phonetic}>{entry.phonetic.uk}</Text>
                      )}
                    </>
                  ) : (
                    <Text className={styles.tagOut}>{isPhrase ? '词组卡片' : '词库未收录'}</Text>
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
                  <Text className={styles.outHint}>
                    {isPhrase
                      ? '已作为词组卡片保存，可点「修改」继续校对拼写。'
                      : '当前词库没有收录这个词，已作为生词卡保留，可点「修改」继续校对。'}
                  </Text>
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
          <View className={styles.moreEntry} onClick={goScan}>
            <Text className={styles.moreEntryText}>继续拍照识词</Text>
          </View>
        </View>
      )}
    </View>
  );
};

export default NotebookPage;
