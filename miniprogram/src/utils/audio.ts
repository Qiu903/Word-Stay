import Taro from '@tarojs/taro';
import type { Accent } from '@/types/progress';
import { SPEAK_REPEAT_MAX, SPEAK_REPEAT_MIN } from './storage';

export type { Accent };

const isH5 = process.env.TARO_ENV === 'h5';

// 同一音频重复播放之间的停顿（毫秒）：给耳朵一个间隙，避免连读成一坨
const REPEAT_GAP_MS = 350;

// 有道词典发音：单词发音更准，type=1 英音，type=2 美音
function getAudioUrl(text: string, accent: Accent): string {
  const type = accent === 'us' ? 2 : 1;
  return `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(text.trim())}&type=${type}`;
}

// 百度翻译 TTS：仅作备用源（微信下载链路里常返回 text/html 反爬页，会被拦下换源）
function getBaiduTtsUrl(text: string): string {
  return `https://fanyi.baidu.com/gettts?lan=en&text=${encodeURIComponent(text.trim())}&spd=3&source=web`;
}

// 当前正在播放的小程序音频实例。每次朗读 / 重复遍都换新实例，
// 旧实例直接销毁：复用旧实例会因播放头停在结尾、内部解码器状态残留而无声或报解码错误
let activePlayer: Taro.InnerAudioContext | null = null;
let h5Audio: HTMLAudioElement | null = null;
// 每次播放递增，旧请求的回调失效，避免上一次的失败降级 / 重复播放覆盖新播放
let playToken = 0;
// 朗读链里的等待计时器（重复间隔 / 失败换源 / 延迟销毁）统一登记，
// 停止朗读或页面隐藏时一并清理，避免离开页面后又自动响起
const playbackTimers = new Set<ReturnType<typeof setTimeout>>();

function schedulePlayback(callback: () => void, delay: number): void {
  const timer = setTimeout(() => {
    playbackTimers.delete(timer);
    callback();
  }, delay);
  playbackTimers.add(timer);
}

function clearPlaybackTimers(): void {
  playbackTimers.forEach((timer) => clearTimeout(timer));
  playbackTimers.clear();
}

// 消费端再做一次边界归一：防止 settings 被篡改或旧数据异常（0/负数/NaN/超大）导致永不播或播太多
function normalizeRepeat(value: unknown): number {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n) || n < SPEAK_REPEAT_MIN) {
    return SPEAK_REPEAT_MIN;
  }
  if (n > SPEAK_REPEAT_MAX) {
    return SPEAK_REPEAT_MAX;
  }
  return n;
}

function stopActivePlayer(): void {
  const player = activePlayer;
  activePlayer = null;
  if (!player) {
    return;
  }
  try {
    player.destroy();
  } catch (error) {
    // 实例可能已被销毁，忽略
  }
}

function stopH5Audio(): void {
  const audio = h5Audio;
  if (!audio) {
    return;
  }
  audio.onended = null;
  audio.onerror = null;
  try {
    audio.pause();
    audio.currentTime = 0;
  } catch (error) {
    // 尚未装载音频或浏览器限制时忽略
  }
}

// 主动停止当前朗读并取消尚未执行的重复 / 换源 / 播放链
export function stopPronunciation(): void {
  playToken += 1;
  clearPlaybackTimers();
  stopActivePlayer();
  stopH5Audio();
}

// 本地音频缓存：同一 URL 只下载一次。
// 部分基础库 / 开发者工具对远程音频做流式解码会报 Unable to decode audio data，
// 先落到本地临时文件再播放可以绕开这条路径，重复播放也不必再次联网。
const localAudioCache = new Map<string, string>();
const localAudioDownloading = new Map<string, Promise<string | null>>();
// 内存里只留少量最常复用的音频临时文件；超出后淘汰最早的一条，
// 防止长时间学习后缓存无限增长（临时文件由小程序框架回收）。
const MAX_LOCAL_AUDIO_CACHE = 24;
// 已确认下载到网页（反爬 / 错误页）的地址：直接换下一个音源，
// 不要再用远程地址播放，否则会触发基础库 WebAudio 解码失败并抛内部异常
const rejectedAudioUrls = new Set<string>();

// 反爬 / 错误页会以 200 返回 text/html，落盘后当音频解码必然失败，
// 这类响应不能进缓存，需要交给备用音源处理
function isHtmlLikeResponse(res: { header?: Record<string, string> }): boolean {
  const header = res.header || {};
  const contentType = String(header['content-type'] || header['Content-Type'] || '').toLowerCase();
  return contentType.includes('text/html') || contentType.includes('application/json');
}

// 临时文件可能被系统清理：缓存命中前先确认文件还能读，不能读就重新下载
function isUsableLocalFile(path: string): boolean {
  try {
    Taro.getFileSystemManager().accessSync(path);
    return true;
  } catch (error) {
    return false;
  }
}

function fetchLocalAudio(url: string): Promise<string | null> {
  const cached = localAudioCache.get(url);
  if (cached) {
    if (isUsableLocalFile(cached)) {
      return Promise.resolve(cached);
    }
    localAudioCache.delete(url);
  }
  const inflight = localAudioDownloading.get(url);
  if (inflight) {
    return inflight;
  }
  const task = Taro.downloadFile({ url })
    .then((res) => {
      if (!res.tempFilePath || res.statusCode !== 200) {
        console.warn('[Audio] 下载失败', { url, statusCode: res.statusCode });
        return null;
      }
      if (isHtmlLikeResponse(res)) {
        rejectedAudioUrls.add(url);
        console.warn('[Audio] 下载内容不是音频', {
          url,
          contentType: res.header?.['content-type'] || res.header?.['Content-Type'],
        });
        return null;
      }
      if (!localAudioCache.has(url) && localAudioCache.size >= MAX_LOCAL_AUDIO_CACHE) {
        const oldest = localAudioCache.keys().next();
        if (!oldest.done) {
          const evictedPath = localAudioCache.get(oldest.value);
          localAudioCache.delete(oldest.value);
          // 临时文件不再被缓存引用后主动删除，避免长期使用堆积占用用户空间
          if (evictedPath && evictedPath !== res.tempFilePath) {
            try {
              Taro.getFileSystemManager().unlink({
                filePath: evictedPath,
                fail: () => {},
              });
            } catch (error) {
              // 文件可能已被系统回收，忽略
            }
          }
        }
      }
      localAudioCache.set(url, res.tempFilePath);
      return res.tempFilePath;
    })
    .catch((error) => {
      console.warn('[Audio] 下载异常', { url, error });
      return null;
    })
    .then((path) => {
      localAudioDownloading.delete(url);
      return path;
    });
  localAudioDownloading.set(url, task);
  return task;
}

function playH5(url: string, fallback: string | undefined, repeat: number): void {
  if (!h5Audio) {
    h5Audio = new Audio();
  }
  const audio = h5Audio;
  const token = (playToken += 1);
  const isCurrent = () => token === playToken;
  let remaining = repeat;

  const clearHandlers = () => {
    audio.onended = null;
    audio.onerror = null;
  };

  const playOnce = (src: string, canFallback: boolean) => {
    if (!isCurrent()) {
      return;
    }
    audio.onended = () => {
      if (!isCurrent()) {
        return;
      }
      remaining -= 1;
      if (remaining > 0) {
        // 播完一遍，停一个间隙再重播同一地址（src 已设置，无需重设）
        schedulePlayback(() => {
          if (!isCurrent()) {
            return;
          }
          audio.currentTime = 0;
          audio.play().catch(() => {});
        }, REPEAT_GAP_MS);
      } else {
        clearHandlers();
      }
    };

    audio.onerror = () => {
      if (!isCurrent()) {
        return;
      }
      if (canFallback && fallback) {
        // 主源失败，降级到备用源；重复链不中断，备用源播完仍按 remaining 继续
        schedulePlayback(() => playOnce(fallback, false), 200);
      } else {
        clearHandlers();
      }
    };

    audio.src = src;
    audio.currentTime = 0;
    audio.play().catch((error) => {
      if (!isCurrent()) {
        return;
      }
      // 被新播放打断时不要触发降级
      if (error && error.name === 'AbortError') {
        return;
      }
      if (canFallback && fallback) {
        schedulePlayback(() => playOnce(fallback, false), 200);
      }
    });
  };

  playOnce(url, true);
}

function playWeapp(url: string, fallback: string | undefined, repeat: number): void {
  const token = (playToken += 1);
  const isCurrent = () => token === playToken;

  // 主源 → 备用源：任一音源成功即可，失败才换下一个
  const sources = fallback ? [url, fallback] : [url];
  let remaining = repeat;

  // 开始一次播放：每次新建播放器实例，避免复用停在结尾的旧实例导致无声 / 解码报错
  function start(index: number, src: string): void {
    if (!isCurrent()) {
      return;
    }
    stopActivePlayer();
    const player = Taro.createInnerAudioContext({ useWebAudioImplement: true });
    activePlayer = player;

    player.onEnded(() => {
      if (!isCurrent()) {
        return;
      }
      remaining -= 1;
      if (remaining <= 0) {
        // 最后一遍播完：异步销毁，避免在自身回调里销毁实例
        schedulePlayback(() => {
          if (isCurrent() && activePlayer === player) {
            stopActivePlayer();
          }
        }, 0);
        return;
      }
      schedulePlayback(() => {
        if (isCurrent()) {
          start(index, src);
        }
      }, REPEAT_GAP_MS);
    });

    player.onError((res?: { errCode?: number; errMsg?: string }) => {
      if (!isCurrent()) {
        return;
      }
      // 错误码：10001 系统错误 / 10002 网络错误 / 10003 文件错误 / 10004 格式错误
      console.warn('[Audio] 播放失败', { src, errCode: res?.errCode, errMsg: res?.errMsg });
      stopActivePlayer();
      // 当前音源不可用（含下载到的其实是错误页）：换下一个音源，已播遍数保留
      schedulePlayback(() => {
        if (isCurrent()) {
          load(index + 1);
        }
      }, 200);
    });

    player.src = src;
    player.play();
  }

  // 优先下载到本地再播放：避开远程流式解码，且同一音频只需下载一次
  function load(index: number): void {
    if (!isCurrent()) {
      return;
    }
    if (index >= sources.length) {
      console.error('[Audio] 主源与备用源均播放失败');
      return;
    }
    const source = sources[index];
    // 该地址已知会返回网页：换下一个音源，避免拿远程地址去解码后崩溃
    if (rejectedAudioUrls.has(source)) {
      load(index + 1);
      return;
    }
    fetchLocalAudio(source).then((local) => {
      if (!isCurrent()) {
        return;
      }
      if (local) {
        start(index, local);
        return;
      }
      // 网络类失败才退回远程地址；已确认是网页的直接换源
      if (rejectedAudioUrls.has(source)) {
        load(index + 1);
        return;
      }
      start(index, source);
    });
  }

  // 新的朗读请求：先停掉上一段，避免两段声音叠在一起
  stopActivePlayer();
  load(0);
}

// 单词 / 词块统一优先用有道：它在开发者工具和真机上都能直接返回 audio/mpeg，
// 百度 gettts 在微信下载链路里会返回 text/html 反爬页，只保留作备用源。
// repeat：朗读遍数，默认 1
export function playPronunciation(text: string, accent: Accent = 'uk', repeat = 1): void {
  const value = text.trim();
  if (!value) {
    return;
  }

  const times = normalizeRepeat(repeat);
  const primary = getAudioUrl(value, accent);
  const fallback = getBaiduTtsUrl(value);

  // 新的朗读会替换旧朗读：清理旧计时器、旧播放器和旧的 H5 音频
  stopPronunciation();
  if (isH5) {
    playH5(primary, fallback, times);
  } else {
    playWeapp(primary, fallback, times);
  }
}
