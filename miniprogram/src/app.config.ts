export default defineAppConfig({
  pages: [
    'pages/home/index',
    'pages/library/index',
    'pages/mine/index',
    'pages/wrongbook/index',
    'pages/detail/index',
    'pages/study/index',
  ],
  window: {
    backgroundTextStyle: 'light',
    navigationBarBackgroundColor: '#f4ede3',
    navigationBarTitleText: '词住会',
    navigationBarTextStyle: 'black',
    backgroundColor: '#f4ede3',
  },
  resizable: false,
  pageOrientation: 'portrait',
  tabBar: {
    color: '#8a7f73',
    selectedColor: '#8c4a3c',
    backgroundColor: '#fffdf8',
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
