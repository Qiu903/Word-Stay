import React, { useEffect, useMemo, useState } from 'react';
import { Button, Image, Input, ScrollView, Text, View } from '@tarojs/components';
import Taro, { useDidShow } from '@tarojs/taro';
import classnames from 'classnames';
import { useWords } from '@/context/words';
import { useLearningData } from '@/hooks/useLearningData';
import { getStats } from '@/utils/learning';
import { lastNDays } from '@/utils/date';
import { clearLearning } from '@/utils/storage';
import { getSyncState, isCloudVerified, subscribeSyncState, syncNow } from '@/utils/cloudSync';
import { cloudReady } from '@/config/cloud';
import type { SyncState } from '@/utils/cloudSync';
import {
  deleteAccount,
  loadLocalProfile,
  loadProfile,
  saveProfile,
  uploadAvatar,
} from '@/utils/userProfile';
import type { UserProfile } from '@/utils/userProfile';
import WordsLoading from '@/components/WordsLoading';
import gearIcon from '@/assets/icons/gear.png';
import starEntryIcon from '@/assets/icons/star-entry.png';
import editIcon from '@/assets/icons/edit.png';
import { loadFavorites } from '@/utils/favorites';
import type { FavoriteItem } from '@/utils/favorites';
import { loadNotebook } from '@/utils/notebook';
import type { NotebookWord } from '@/utils/notebook';
import styles from './index.module.scss';

function heatLevel(count: number, max: number): number {
  if (count <= 0) {
    return 0;
  }
  const ratio = count / max;
  if (ratio > 0.66) {
    return 3;
  }
  if (ratio > 0.33) {
    return 2;
  }
  return 1;
}

function formatSyncTime(timestamp: number): string {
  const date = new Date(timestamp);
  const pad = (value: number) => (value < 10 ? `0${value}` : `${value}`);
  return `${date.getMonth() + 1}/${date.getDate()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const MinePage: React.FC = () => {
  const { progress, settings, activity, refresh, updateSettings } = useLearningData();
  const { words, loading } = useWords();
  const stats = useMemo(() => getStats(words, progress, activity), [words, progress, activity]);
  const maxActivity = Math.max(1, ...stats.activity7.map((item) => item.count));

  const [sync, setSync] = useState<SyncState>(() => getSyncState());
  useEffect(() => subscribeSyncState(setSync), []);

  const [profile, setProfile] = useState<UserProfile>(() => loadLocalProfile());
  const [nickname, setNickname] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [favorites, setFavorites] = useState<FavoriteItem[]>(() => loadFavorites());
  const [notebook, setNotebook] = useState<NotebookWord[]>(() => loadNotebook());
  useDidShow(() => {
    setFavorites(loadFavorites());
    setNotebook(loadNotebook());
  });
  useEffect(() => {
    let alive = true;
    loadProfile()
      .then((next) => {
        if (!alive) {
          return;
        }
        setProfile(next);
        setNickname(next.nickname);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const openSettings = () => {
    setSettingsOpen(true);
    Taro.hideTabBar({ animation: false }).catch(() => undefined);
  };

  const closeSettings = () => {
    setSettingsOpen(false);
    Taro.showTabBar({ animation: false }).catch(() => undefined);
  };

  const syncStatusText = useMemo(() => {
    if (sync.status === 'disabled') {
      return sync.message;
    }
    if (sync.status === 'error' || sync.status === 'syncing') {
      return sync.message;
    }
    if (sync.lastSyncedAt) {
      return `上次同步 ${formatSyncTime(sync.lastSyncedAt)}`;
    }
    return '尚未同步';
  }, [sync]);

  const handleManualSync = () => {
    if (sync.status === 'disabled' || sync.status === 'syncing') {
      return;
    }
    Taro.showToast({ title: '开始同步', icon: 'none' });
    syncNow()
      .then(() => {
        refresh();
        const next = getSyncState();
        Taro.showToast({
          title: next.status === 'success' ? '同步完成' : next.message,
          icon: 'none',
        });
      })
      .catch(() => {
        Taro.showToast({ title: '同步失败，请稍后再试', icon: 'none' });
      });
  };

  const heatDays = useMemo(
    () => lastNDays(28).map(({ date }) => ({ date, count: activity[date] || 0 })),
    [activity],
  );
  const heatMax = Math.max(1, ...heatDays.map((day) => day.count));
  const heatTotal = heatDays.reduce((sum, day) => sum + day.count, 0);

  const adjust = (field: 'dailyNew' | 'dailyReview', delta: number) => {
    const step = field === 'dailyNew' ? 10 : 20;
    const min = field === 'dailyNew' ? 5 : 10;
    const max = field === 'dailyNew' ? 200 : 400;
    const current = settings[field];
    const next = Math.min(max, Math.max(min, current + delta * step));

    if (next === current) {
      Taro.showToast({ title: `范围 ${min}–${max}`, icon: 'none' });
      return;
    }
    if (field === 'dailyNew') {
      updateSettings({ dailyNew: next });
    } else {
      updateSettings({ dailyReview: next });
    }

    const tooMuch = field === 'dailyNew' ? next > 100 : next > 200;
    Taro.showToast({
      title: tooMuch ? '已保存，量大注意休息' : '已保存',
      icon: 'none',
      duration: tooMuch ? 2400 : 1500,
    });
  };

  const setExampleCount = (count: 1 | 2 | 3) => {
    updateSettings({ exampleCount: count });
    Taro.showToast({ title: '已保存', icon: 'none' });
  };

  const setAccent = (accent: 'uk' | 'us') => {
    updateSettings({ accent });
    Taro.showToast({ title: '已保存', icon: 'none' });
  };

  const handleReset = () => {
    Taro.showModal({
      title: '清空学习记录',
      content: '会删除所有词块的学习进度和连续天数，词库本身不受影响。确定清空吗？',
      confirmText: '清空',
      confirmColor: '#a23b2e',
    })
      .then((result) => {
        if (!result.confirm) {
          return;
        }
        clearLearning();
        refresh();
        Taro.showToast({ title: '已清空', icon: 'success' });
      })
      .catch((error) => {
        console.error('[Mine] 清空学习记录失败', error);
      });
  };

  const handleChooseAvatar = (event: any) => {
    const avatarUrl = event?.detail?.avatarUrl;
    if (!avatarUrl) {
      return;
    }
    if (!cloudReady() || !isCloudVerified()) {
      setProfile((prev) => ({ ...prev, avatarFileId: avatarUrl }));
      return;
    }
    setSavingProfile(true);
    uploadAvatar(avatarUrl)
      .then((fileId) => setProfile((prev) => ({ ...prev, avatarFileId: fileId })))
      .catch(() => setProfile((prev) => ({ ...prev, avatarFileId: avatarUrl })))
      .finally(() => setSavingProfile(false));
  };

  const handleSaveProfile = () => {
    if (savingProfile) {
      return;
    }
    setSavingProfile(true);
    saveProfile({ ...profile, nickname: nickname.trim() })
      .then((next) => {
        setProfile(next);
        setNickname(next.nickname);
        Taro.showToast({ title: '已保存', icon: 'success' });
      })
      .catch(() => Taro.showToast({ title: '保存失败', icon: 'none' }))
      .finally(() => setSavingProfile(false));
  };

  const handleDeleteAccount = () => {
    Taro.showModal({
      title: '注销账号',
      content: '会永久删除云端的全部学习进度和资料，并清空本机数据，无法恢复。确定注销吗？',
      confirmText: '注销',
      confirmColor: '#a23b2e',
    })
      .then((result) => {
        if (!result.confirm) {
          return;
        }
        if (!cloudReady() || !isCloudVerified()) {
          Taro.showToast({ title: '云环境未就绪', icon: 'none' });
          return;
        }
        setDeleting(true);
        return deleteAccount()
          .then(() => {
            Taro.showToast({ title: '已注销', icon: 'success' });
            setTimeout(() => {
              Taro.showTabBar({ animation: false }).catch(() => undefined);
              Taro.clearStorageSync();
              Taro.reLaunch({ url: '/pages/home/index' });
            }, 600);
          })
          .catch(() => Taro.showToast({ title: '注销失败，请稍后再试', icon: 'none' }))
          .finally(() => setDeleting(false));
      })
      .catch((error) => console.error('[Mine] 注销账号失败', error));
  };

  if (loading) {
    return <WordsLoading />;
  }

  return (
    <View className={styles.page}>
      <View className={styles.masthead}>
        <Text className={styles.brand}>我的</Text>
        <View className={styles.mastRule} />
        <Text className={styles.mastLabel}>Mine</Text>
      </View>

      <View className={styles.head}>
        <Text className={styles.title}>学习档案</Text>
        <Text className={styles.subtitle}>进度保存在本机，云端自动备份</Text>
      </View>

      <View className={styles.statsGrid}>
        <View className={styles.statTile}>
          <Text className={styles.statValue}>{stats.learnedChunks}</Text>
          <Text className={styles.statLabel}>已学词块</Text>
        </View>
        <View className={styles.statTile}>
          <Text className={styles.statValue}>{stats.masteredChunks}</Text>
          <Text className={styles.statLabel}>已掌握</Text>
        </View>
        <View className={styles.statTile}>
          <Text className={styles.statValue}>{stats.streak}</Text>
          <Text className={styles.statLabel}>连续天数</Text>
        </View>
        <View className={styles.statTile}>
          <Text className={styles.statValue}>{stats.todayReviewed}</Text>
          <Text className={styles.statLabel}>今日复习</Text>
        </View>
      </View>

      <View className={styles.card}>
        <View className={styles.cardHead}>
          <Text className={styles.cardTitle}>最近 7 天</Text>
          <Text className={styles.cardMeta}>共 {stats.totalChunks} 个词块</Text>
        </View>
        <View className={styles.chart}>
          {stats.activity7.map((item) => (
            <View key={item.date} className={styles.barCol}>
              <Text className={styles.barCount}>{item.count}</Text>
              <View className={styles.barTrack}>
                <View
                  className={classnames(styles.bar, item.count === 0 && styles.barEmpty)}
                  style={{ height: `${Math.max(6, Math.round((item.count / maxActivity) * 100))}%` }}
                />
              </View>
              <Text className={styles.barLabel}>{item.label.replace('周', '')}</Text>
            </View>
          ))}
        </View>
      </View>

      <View className={styles.card}>
        <View className={styles.cardHead}>
          <Text className={styles.cardTitle}>近 28 天</Text>
          <Text className={styles.cardMeta}>共 {heatTotal} 次</Text>
        </View>
        <View className={styles.heatmap}>
          {heatDays.map((day) => (
            <View
              key={day.date}
              className={classnames(styles.heatCell, styles[`heat${heatLevel(day.count, heatMax)}`])}
            />
          ))}
        </View>
        <View className={styles.heatLegend}>
          <Text className={styles.heatLegendText}>少</Text>
          <View className={classnames(styles.heatDot, styles.heat0)} />
          <View className={classnames(styles.heatDot, styles.heat1)} />
          <View className={classnames(styles.heatDot, styles.heat2)} />
          <View className={classnames(styles.heatDot, styles.heat3)} />
          <Text className={styles.heatLegendText}>多</Text>
        </View>
      </View>

      <Text className={styles.groupLabel}>手写识词</Text>

      <View
        className={styles.settingsEntry}
        onClick={() => Taro.navigateTo({ url: '/pages/scan/index' })}
      >
        <View className={styles.settingsEntryMain}>
          <Image className={styles.settingsIcon} src={editIcon} mode="aspectFit" />
          <View className={styles.settingsEntryText}>
            <Text className={styles.settingsEntryLabel}>拍照识词</Text>
            <Text className={styles.settingsEntryHint}>
              {notebook.length
                ? `生词本已存 ${notebook.length} 张卡片 · 上传单词本照片识别`
                : '上传手写单词本照片，识别成单词卡'}
            </Text>
          </View>
        </View>
        <Text className={styles.settingsEntryArrow}>›</Text>
      </View>

      <Text className={styles.groupLabel}>收藏与设置</Text>

      <View
        className={styles.settingsEntry}
        onClick={() => Taro.navigateTo({ url: '/pages/favorites/index' })}
      >
        <View className={styles.settingsEntryMain}>
          <Image
            className={styles.settingsIcon}
            style={{ width: '44rpx', height: '44rpx' }}
            src={starEntryIcon}
            mode="aspectFit"
          />
          <View className={styles.settingsEntryText}>
            <Text className={styles.settingsEntryLabel}>收藏本</Text>
            <Text className={styles.settingsEntryHint}>
              {favorites.length ? `已收藏 ${favorites.length} 个词块` : '还没有收藏的词块'}
            </Text>
          </View>
        </View>
        <Text className={styles.settingsEntryArrow}>›</Text>
      </View>

      <View className={styles.settingsEntry} onClick={openSettings}>
        <View className={styles.settingsEntryMain}>
          <Image className={styles.settingsIcon} src={gearIcon} mode="aspectFit" />
          <View className={styles.settingsEntryText}>
            <Text className={styles.settingsEntryLabel}>设置</Text>
            <Text className={styles.settingsEntryHint}>头像昵称 · 账号同步 · 学习偏好</Text>
          </View>
        </View>
        <Text className={styles.settingsEntryArrow}>›</Text>
      </View>

      <View className={styles.about}>
        <Text className={styles.aboutBrand}>词住会 · Words Stay</Text>
        <Text className={styles.aboutText}>一个只做词块的背单词工具</Text>
        <Text className={styles.aboutText}>版本 0.1.0</Text>
      </View>

      {settingsOpen && (
        <View className={styles.overlay} catchMove>
          <View className={styles.mask} onClick={closeSettings} />
          <View className={styles.sheet}>
            <View className={styles.sheetHead}>
              <Text className={styles.sheetTitle}>设置</Text>
              <View className={styles.sheetClose} onClick={closeSettings}>
                <Text className={styles.sheetCloseText}>关闭</Text>
              </View>
            </View>

            <ScrollView scrollY className={styles.sheetBody}>
              <View className={styles.sheetContent}>
                <View className={styles.card}>
                  <View className={styles.cardHead}>
                    <Text className={styles.cardTitle}>头像与昵称</Text>
                    <Text className={styles.cardMeta}>
                      {sync.status === 'disabled' ? '仅本机' : '云端备份'}
                    </Text>
                  </View>
                  <View className={styles.profileRow}>
                    <Button
                      className={styles.avatarBtn}
                      openType="chooseAvatar"
                      onChooseAvatar={handleChooseAvatar}
                    >
                      {profile.avatarFileId ? (
                        <Image className={styles.avatar} src={profile.avatarFileId} mode="aspectFill" />
                      ) : (
                        <View className={styles.avatarFallback}>
                          <Text className={styles.avatarFallbackText}>选择头像</Text>
                        </View>
                      )}
                    </Button>
                    <Input
                      className={styles.nicknameInput}
                      type="nickname"
                      value={nickname}
                      placeholder="输入昵称"
                      onInput={(event) => setNickname(event.detail.value)}
                    />
                  </View>
                  <View className={styles.profileActions}>
                    <Text className={styles.settingHint}>
                      {sync.status === 'disabled'
                        ? '未开启云同步，头像昵称只保存在本机'
                        : '头像昵称会随微信账号备份到云端'}
                    </Text>
                    <View className={styles.saveBtn} onClick={handleSaveProfile}>
                      <Text className={styles.saveText}>{savingProfile ? '保存中…' : '保存'}</Text>
                    </View>
                  </View>
                </View>

                <View className={styles.card}>
                  <View className={styles.cardHead}>
                    <Text className={styles.cardTitle}>账号与同步</Text>
                    <Text className={styles.cardMeta}>
                      {sync.status === 'disabled' ? '本地模式' : '微信云'}
                    </Text>
                  </View>
                  <Text className={styles.settingHint}>
                    {sync.status === 'disabled'
                      ? '进度只保存在这台手机上。配置云环境后，会自动开启多端同步和备份。'
                      : '用微信身份自动识别账号，换手机打开同一微信即可恢复进度。'}
                  </Text>
                  <View className={styles.syncRow}>
                    <Text className={styles.syncMeta}>{syncStatusText}</Text>
                    {sync.status !== 'disabled' && (
                      <View className={styles.syncBtn} onClick={handleManualSync}>
                        <Text className={styles.syncText}>
                          {sync.status === 'syncing' ? '同步中…' : '立即同步'}
                        </Text>
                      </View>
                    )}
                  </View>
                </View>

                <View className={styles.card}>
                  <Text className={styles.cardTitle}>学习设置</Text>

                  <View className={styles.settingRow}>
                    <View className={styles.settingInfo}>
                      <Text className={styles.settingLabel}>每日新学</Text>
                      <Text className={styles.settingHint}>
                        {settings.dailyNew > 100
                          ? '已超过建议量，注意休息，可分成多次完成'
                          : '每次最多学多少个新词块'}
                      </Text>
                    </View>
                    <View className={styles.stepper}>
                      <View className={styles.stepBtn} onClick={() => adjust('dailyNew', -1)}>
                        <Text className={styles.stepSymbol}>−</Text>
                      </View>
                      <Text className={styles.stepValue}>{settings.dailyNew}</Text>
                      <View className={styles.stepBtn} onClick={() => adjust('dailyNew', 1)}>
                        <Text className={styles.stepSymbol}>+</Text>
                      </View>
                    </View>
                  </View>

                  <View className={styles.settingRow}>
                    <View className={styles.settingInfo}>
                      <Text className={styles.settingLabel}>每日复习</Text>
                      <Text className={styles.settingHint}>
                        {settings.dailyReview > 200
                          ? '已超过建议量，注意休息，可分成多次完成'
                          : '每次最多复习多少个到期词块'}
                      </Text>
                    </View>
                    <View className={styles.stepper}>
                      <View className={styles.stepBtn} onClick={() => adjust('dailyReview', -1)}>
                        <Text className={styles.stepSymbol}>−</Text>
                      </View>
                      <Text className={styles.stepValue}>{settings.dailyReview}</Text>
                      <View className={styles.stepBtn} onClick={() => adjust('dailyReview', 1)}>
                        <Text className={styles.stepSymbol}>+</Text>
                      </View>
                    </View>
                  </View>

                  <View className={styles.settingColumn}>
                    <View className={styles.settingInfo}>
                      <Text className={styles.settingLabel}>例句数量</Text>
                      <Text className={styles.settingHint}>从简单到难依次显示</Text>
                    </View>
                    <View className={styles.segment}>
                      {[1, 2, 3].map((count) => (
                        <View
                          key={count}
                          className={classnames(
                            styles.segmentItem,
                            settings.exampleCount === count && styles.segmentActive,
                          )}
                          onClick={() => setExampleCount(count as 1 | 2 | 3)}
                        >
                          <Text
                            className={classnames(
                              styles.segmentText,
                              settings.exampleCount === count && styles.segmentTextActive,
                            )}
                          >
                            {count} 条
                          </Text>
                        </View>
                      ))}
                    </View>
                  </View>

                  <View className={styles.settingRow}>
                    <View className={styles.settingInfo}>
                      <Text className={styles.settingLabel}>发音口音</Text>
                      <Text className={styles.settingHint}>点击发音按钮时使用的读音</Text>
                    </View>
                    <View className={styles.segment}>
                      {(['uk', 'us'] as const).map((accent) => (
                        <View
                          key={accent}
                          className={classnames(
                            styles.segmentItem,
                            settings.accent === accent && styles.segmentActive,
                          )}
                          onClick={() => setAccent(accent)}
                        >
                          <Text
                            className={classnames(
                              styles.segmentText,
                              settings.accent === accent && styles.segmentTextActive,
                            )}
                          >
                            {accent === 'uk' ? '英音' : '美音'}
                          </Text>
                        </View>
                      ))}
                    </View>
                  </View>

                  <View className={styles.settingRow}>
                    <View className={styles.settingInfo}>
                      <Text className={styles.settingLabel}>单词朗读遍数</Text>
                      <Text className={styles.settingHint}>点击单词发音时朗读几遍</Text>
                    </View>
                    <View className={styles.segment}>
                      {[1, 2, 3, 4, 5].map((count) => (
                        <View
                          key={count}
                          className={classnames(
                            styles.segmentItem,
                            settings.speakRepeatWord === count && styles.segmentActive,
                          )}
                          onClick={() => updateSettings({ speakRepeatWord: count })}
                        >
                          <Text
                            className={classnames(
                              styles.segmentText,
                              settings.speakRepeatWord === count && styles.segmentTextActive,
                            )}
                          >
                            {count} 遍
                          </Text>
                        </View>
                      ))}
                    </View>
                  </View>

                  <View className={styles.settingRow}>
                    <View className={styles.settingInfo}>
                      <Text className={styles.settingLabel}>词组朗读遍数</Text>
                      <Text className={styles.settingHint}>点击词块发音时朗读几遍</Text>
                    </View>
                    <View className={styles.segment}>
                      {[1, 2, 3, 4, 5].map((count) => (
                        <View
                          key={count}
                          className={classnames(
                            styles.segmentItem,
                            settings.speakRepeatChunk === count && styles.segmentActive,
                          )}
                          onClick={() => updateSettings({ speakRepeatChunk: count })}
                        >
                          <Text
                            className={classnames(
                              styles.segmentText,
                              settings.speakRepeatChunk === count && styles.segmentTextActive,
                            )}
                          >
                            {count} 遍
                          </Text>
                        </View>
                      ))}
                    </View>
                  </View>
                </View>

                <View className={styles.resetCard}>
                  <View className={styles.settingInfo}>
                    <Text className={styles.settingLabel}>清空学习记录</Text>
                    <Text className={styles.settingHint}>只删除进度，词库和设置保留</Text>
                  </View>
                  <View className={styles.resetBtn} onClick={handleReset}>
                    <Text className={styles.resetText}>清空</Text>
                  </View>
                </View>

                <View className={styles.resetCard}>
                  <View className={styles.settingInfo}>
                    <Text className={styles.settingLabel}>注销账号</Text>
                    <Text className={styles.settingHint}>删除云端进度与资料，并清空本机数据</Text>
                  </View>
                  <View className={styles.resetBtn} onClick={handleDeleteAccount}>
                    <Text className={styles.resetText}>{deleting ? '处理中…' : '注销'}</Text>
                  </View>
                </View>
              </View>
            </ScrollView>
          </View>
        </View>
      )}
    </View>
  );
};

export default MinePage;
