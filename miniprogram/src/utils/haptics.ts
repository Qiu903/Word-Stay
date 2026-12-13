import Taro from '@tarojs/taro';

const isWeapp = process.env.TARO_ENV === 'weapp';

// 轻触反馈：用于图标 / 图片点击（收藏、发音、返回等），与 :active 缩放配合形成"按下去"的触感
export function tap(): void {
  if (!isWeapp) return;
  try {
    Taro.vibrateShort({ type: 'light' }).catch(() => {});
  } catch {
    // 忽略不支持或调用失败的环境
  }
}

// 明确反馈：用于评分、开关等有语义结果的操作
export function impact(): void {
  if (!isWeapp) return;
  try {
    Taro.vibrateShort({ type: 'medium' }).catch(() => {});
  } catch {
    // 忽略
  }
}
