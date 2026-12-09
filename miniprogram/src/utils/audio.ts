import Taro from '@tarojs/taro';
import type { Accent } from '@/types/progress';

export type { Accent };

const isH5 = process.env.TARO_ENV === 'h5';

// 有道词典发音：单词发音更准，type=1 英音，type=2 美音
export function getAudioUrl(text: string, accent: Accent = 'uk'): string {
  const type = accent === 'us' ? 2 : 1;
  return `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(text.trim())}&type=${type}`;
}

// 百度翻译 TTS：词组和长句更稳定
export function getBaiduTtsUrl(text: string): string {
  return `https://fanyi.baidu.com/gettts?lan=en&text=${encodeURIComponent(text.trim())}&spd=3&source=web`;
}

let innerAudio: Taro.InnerAudioContext | null = null;
let innerErrorHandler: (() => void) | null = null;
let h5Audio: HTMLAudioElement | null = null;
// 每次播放递增，旧请求的回调失效，避免上一次的失败降级覆盖新播放
let playToken = 0;

function getInnerAudio(): Taro.InnerAudioContext {
  if (!innerAudio) {
    innerAudio = Taro.createInnerAudioContext();
  }
  return innerAudio;
}

function playH5(url: string, fallback?: string): void {
  if (!h5Audio) {
    h5Audio = new Audio();
  }
  const audio = h5Audio;
  const token = (playToken += 1);
  const isCurrent = () => token === playToken;

  audio.pause();
  audio.currentTime = 0;

  const playSrc = (src: string, next?: string) => {
    if (!isCurrent()) {
      return;
    }
    if (next) {
      const retrySrc = next;
      audio.onerror = () => {
        if (!isCurrent()) {
          return;
        }
        audio.onerror = null;
        setTimeout(() => playSrc(retrySrc), 200);
      };
    } else {
      audio.onerror = null;
    }
    audio.src = src;
    audio.play().catch((error) => {
      if (!isCurrent()) {
        return;
      }
      // 被新播放打断时不要触发降级
      if (error && error.name === 'AbortError') {
        return;
      }
      if (next) {
        setTimeout(() => playSrc(next), 200);
      }
    });
  };

  playSrc(url, fallback);
}

function playWeapp(url: string, fallback?: string): void {
  const player = getInnerAudio();
  const token = (playToken += 1);
  const isCurrent = () => token === playToken;

  if (innerErrorHandler) {
    player.offError(innerErrorHandler);
    innerErrorHandler = null;
  }
  try {
    player.stop();
  } catch (error) {
    // 尚未播放时 stop 可能抛错，忽略
  }

  const handleError = () => {
    if (!isCurrent()) {
      return;
    }
    if (innerErrorHandler) {
      player.offError(innerErrorHandler);
      innerErrorHandler = null;
    }
    if (fallback) {
      const retrySrc = fallback;
      setTimeout(() => {
        if (!isCurrent()) {
          return;
        }
        player.src = retrySrc;
        player.play();
      }, 200);
    }
  };

  innerErrorHandler = handleError;
  player.onError(handleError);
  player.src = url;
  player.play();
}

// 单词 / 词块：单词优先有道（保留英音美音），词组优先百度（更稳定）
export function playPronunciation(text: string, accent: Accent = 'uk'): void {
  const value = text.trim();
  if (!value) {
    return;
  }

  const isPhrase = /\s/.test(value);
  const primary = isPhrase ? getBaiduTtsUrl(value) : getAudioUrl(value, accent);
  const fallback = isPhrase ? getAudioUrl(value, accent) : getBaiduTtsUrl(value);

  if (isH5) {
    playH5(primary, fallback);
  } else {
    playWeapp(primary, fallback);
  }
}
