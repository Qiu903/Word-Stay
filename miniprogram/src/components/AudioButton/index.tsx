import React from 'react';
import { Image, Text, View } from '@tarojs/components';
import classnames from 'classnames';
import { playPronunciation, type Accent } from '@/utils/audio';
import speakerIcon from '@/assets/icons/speaker.png';
import styles from './index.module.scss';

interface AudioButtonProps {
  text: string;
  accent?: Accent;
  label?: string;
  variant?: 'text' | 'icon';
}

const AudioButton: React.FC<AudioButtonProps> = ({
  text,
  accent = 'uk',
  label = '发音',
  variant = 'text',
}) => {
  const handlePlay = (event: { stopPropagation?: () => void }) => {
    event?.stopPropagation?.();
    playPronunciation(text, accent);
  };

  return (
    <View className={classnames(styles.btn, variant === 'icon' && styles.iconBtn)} onClick={handlePlay}>
      {variant === 'icon' ? (
        <Image className={styles.icon} src={speakerIcon} mode="aspectFit" />
      ) : (
        <Text className={styles.label}>{label}</Text>
      )}
    </View>
  );
};

export default AudioButton;
