import React, { useEffect, useRef, useState } from 'react';
import { Image, View } from '@tarojs/components';
import classnames from 'classnames';
import { playPronunciation, type Accent } from '@/utils/audio';
import { tap } from '@/utils/haptics';
import speakerIcon from '@/assets/icons/speaker.png';
import styles from './index.module.scss';

interface AudioButtonProps {
  text: string;
  accent?: Accent;
  repeat?: number;
}

const AudioButton: React.FC<AudioButtonProps> = ({ text, accent = 'uk', repeat = 1 }) => {
  // 每次点击自增：让图标和声波元素重新挂载，动画可以连续触发
  const [pulse, setPulse] = useState(0);
  const [playing, setPlaying] = useState(false);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (hideTimerRef.current) {
        clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
    },
    [],
  );

  const handlePlay = (event: { stopPropagation?: () => void }) => {
    event?.stopPropagation?.();
    playPronunciation(text, accent, repeat);
    tap();
    setPulse((value) => value + 1);
    setPlaying(true);
    if (hideTimerRef.current) {
      clearTimeout(hideTimerRef.current);
    }
    hideTimerRef.current = setTimeout(() => {
      setPlaying(false);
      hideTimerRef.current = null;
    }, 800);
  };

  return (
    <View className={classnames(styles.btn, styles.iconBtn)} onClick={handlePlay}>
      <View className={styles.iconWrap}>
        {playing && (
          <>
            <View key={`ring-a-${pulse}`} className={classnames(styles.ring, styles.ringA)} />
            <View key={`ring-b-${pulse}`} className={classnames(styles.ring, styles.ringB)} />
          </>
        )}
        <Image
          key={`speaker-${pulse}`}
          className={classnames(styles.icon, playing && styles.iconPulse)}
          src={speakerIcon}
          mode="aspectFit"
        />
      </View>
    </View>
  );
};

export default AudioButton;
