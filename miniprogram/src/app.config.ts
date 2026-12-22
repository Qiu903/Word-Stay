export default defineAppConfig({
  pages: [
    'pages/home/index',
    'pages/library/index',
    'pages/mine/index',
    'pages/wrongbook/index',
    'pages/detail/index',
    'pages/favorites/index',
    'pages/study/index',
    'pages/scan/index',
    'pages/notebook/index',
    'pages/report/index',
    'pages/feedback/index',
  ],
  window: {
    backgroundTextStyle: 'light',
    navigationBarBackgroundColor: '#f4efe4',
    navigationBarTitleText: '词块随身记',
    navigationBarTextStyle: 'black',
    backgroundColor: '#f4efe4',
  },
  resizable: false,
  tabBar: {
    color: '#8c8175',
    selectedColor: '#b04a2f',
    backgroundColor: '#fbf7ee',
    borderStyle: 'white',
    list: [
      {
        pagePath: 'pages/home/index',
        text: '今日',
        iconPath: 'assets/tabbar/home.png',
        selectedIconPath: 'assets/tabbar/home-selected.png',
      },
      {
        pagePath: 'pages/library/index',
        text: '词库',
        iconPath: 'assets/tabbar/library.png',
        selectedIconPath: 'assets/tabbar/library-selected.png',
      },
      {
        pagePath: 'pages/mine/index',
        text: '我的',
        iconPath: 'assets/tabbar/mine.png',
        selectedIconPath: 'assets/tabbar/mine-selected.png',
      },
    ],
  },
});
