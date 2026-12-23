import { useEffect } from 'react';
import Taro, { useDidShow, useDidHide } from '@tarojs/taro';
import { initCloudSync, isCloudVerified, subscribeSyncState, syncOnShow } from '@/utils/cloudSync';
import { isAccountDeletionPending } from '@/utils/storage';
import { deleteAccount } from '@/utils/userProfile';
import { stopPronunciation } from '@/utils/audio';
import { refreshWords } from '@/store/wordStore';
import { WordsProvider } from '@/context/words';
// 全局样式
import './app.scss';

function App(props) {
  // 可以使用所有的 React Hooks
  useEffect(() => {
    // 云初始化成功进入 idle 时立即刷新词库，不等 user_state 同步这一整轮网络请求结束。
    // 初始化失败后的自动重试里再次进入 idle 也会触发，refreshWords 本身可复用进行中的请求。
    const unsubscribe = subscribeSyncState((next) => {
      if (next.status === 'idle') {
        void refreshWords();
      }
    });
    // 启动时初始化微信云同步（未配置云环境时自动退化为纯本地模式）
    // 云就绪后刷新一次词库（词库 Provider 挂载可能早于云初始化）
    initCloudSync().then(async () => {
      // 上次注销请求可能是「云端已删但响应丢失 / 本地清到一半进程被杀」。
      // 此时同步入口仍处于暂停状态，先幂等重试注销，成功后才清本地并恢复同步。
      if (isAccountDeletionPending() && isCloudVerified()) {
        try {
          await deleteAccount();
          Taro.showToast({ title: '已注销', icon: 'success' });
          Taro.reLaunch({ url: '/pages/home/index' });
        } catch (error: any) {
          console.warn('[App] 未完成的注销重试失败', error);
          if (error && error.accountDeletionPending) {
            Taro.showToast({
              title: '注销待确认，云同步已暂停',
              icon: 'none',
              duration: 3000,
            });
          }
        }
      }
      void refreshWords();
    });
    return unsubscribe;
  }, []);

  // 对应 onShow：回到前台时顺带同步一次
  useDidShow(() => {
    syncOnShow();
  });

  // 对应 onHide
  useDidHide(() => {
    stopPronunciation();
  });

  return <WordsProvider>{props.children}</WordsProvider>;
}

export default App;
