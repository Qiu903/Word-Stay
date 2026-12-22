import { useEffect, useState } from 'react';
import { useDidShow } from '@tarojs/taro';
import { todayKey } from '@/utils/date';

// 到下一个午夜后 1 秒触发；页面若在后台被挂起，回前台时 useDidShow 还会再校准一次
function msUntilNextDay(): number {
  const now = new Date();
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1, 0).getTime();
  return Math.max(1000, next - now.getTime());
}

/**
 * 返回“今天”的日期 key（YYYY-MM-DD），并在跨过午夜、回到前台时自动刷新。
 * 首页的今日计划、单词详情的复习状态都依赖它：只读一次 todayKey() 的话，
 * 用户让小程序停留在前台过夜后会一直看到昨天的数据。
 */
export function useToday(): string {
  const [today, setToday] = useState(() => todayKey());

  const refresh = () => {
    const next = todayKey();
    setToday((prev) => (prev === next ? prev : next));
  };

  useDidShow(refresh);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      timer = setTimeout(() => {
        if (cancelled) {
          return;
        }
        refresh();
        schedule();
      }, msUntilNextDay());
    };
    schedule();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, []);

  return today;
}
