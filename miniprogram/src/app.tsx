import React, { useEffect } from 'react';
import { useDidShow, useDidHide } from '@tarojs/taro';
import { initCloudSync, syncOnShow } from '@/utils/cloudSync';
import { refreshWords } from '@/store/wordStore';
import { WordsProvider } from '@/context/words';
// 全局样式
import './app.scss';

function App(props) {
  // 可以使用所有的 React Hooks
  useEffect(() => {
    // 启动时初始化微信云同步（未配置云环境时自动退化为纯本地模式）
    // 云就绪后刷新一次词库（词库 Provider 挂载可能早于云初始化）
    initCloudSync().then(() => {
      void refreshWords();
    });
  }, []);

  // 对应 onShow：回到前台时顺带同步一次
  useDidShow(() => {
    syncOnShow();
  });

  // 对应 onHide
  useDidHide(() => {});

  return <WordsProvider>{props.children}</WordsProvider>;
}

export default App;
