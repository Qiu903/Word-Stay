import React, { useState } from 'react';
import { Image, Text, View } from '@tarojs/components';
import Taro, { useDidShow } from '@tarojs/taro';
import { loadFavorites, removeFavorite } from '@/utils/favorites';
import type { FavoriteItem } from '@/utils/favorites';
import starFilledIcon from '@/assets/icons/star-filled.png';
import starOutlineIcon from '@/assets/icons/star-outline.png';
import { tap } from '@/utils/haptics';
import styles from './index.module.scss';

const FavoritesPage: React.FC = () => {
  const [items, setItems] = useState<FavoriteItem[]>(() => loadFavorites());

  useDidShow(() => {
    setItems(loadFavorites());
  });

  const handleRemove = (key: string) => {
    const next = removeFavorite(key);
    setItems(next);
    tap();
    Taro.showToast({ title: '已移出收藏本', icon: 'none' });
  };

  const goDetail = (word: string) => {
    Taro.navigateTo({ url: `/pages/detail/index?word=${encodeURIComponent(word)}` });
  };

  const goStudy = () => {
    Taro.switchTab({ url: '/pages/home/index' });
  };

  return (
    <View className={styles.page}>
      <View className={styles.masthead}>
        <Text className={styles.brand}>收藏本</Text>
        <View className={styles.mastRule} />
        <Text className={styles.mastLabel}>Favorites</Text>
      </View>

      <View className={styles.head}>
        <Text className={styles.title}>收进来的词块</Text>
        <Text className={styles.subtitle}>
          {items.length ? `共 ${items.length} 个词块，点击可查看单词详情` : '把想重看的词块收进来'}
        </Text>
      </View>

      {items.length === 0 ? (
        <View className={styles.empty}>
          <Image className={styles.emptyIcon} src={starOutlineIcon} mode="aspectFit" />
          <Text className={styles.emptyTitle}>还没有收藏</Text>
          <Text className={styles.emptyText}>
            在学习和复习页面，点左上角的星星就能把当前词块收进这里。
          </Text>
          <View className={styles.emptyBtn} onClick={goStudy}>
            <Text className={styles.emptyBtnText}>去学习</Text>
          </View>
        </View>
      ) : (
        <View className={styles.list}>
          {items.map((item) => (
            <View key={item.key} className={styles.item} onClick={() => goDetail(item.word)}>
              <View className={styles.itemMain}>
                <View className={styles.itemTop}>
                  <Text className={styles.itemWord}>{item.word}</Text>
                  <Text className={styles.itemChunk}>{item.chunk}</Text>
                </View>
                <Text className={styles.itemCn}>{item.cn}</Text>
              </View>
              <View
                className={styles.starBtn}
                onClick={(event) => {
                  event.stopPropagation();
                  handleRemove(item.key);
                }}
              >
                <Image className={styles.star} src={starFilledIcon} mode="aspectFit" />
              </View>
            </View>
          ))}
        </View>
      )}
    </View>
  );
};

export default FavoritesPage;
