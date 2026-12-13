/**
 * 微信云开发环境配置
 *
 * 使用步骤：
 * 1. 用正式 AppID 注册小程序（游客模式不支持云开发）
 * 2. 微信开发者工具 → 云开发 → 创建环境，复制环境 ID
 * 3. 把环境 ID 填到下面的 CLOUD_ENV_ID
 * 4. 在云数据库新建集合 user_state，权限设为「仅创建者可读写」
 * 5. 新建集合 user_profile，权限同样设为「仅创建者可读写」（资料按 openid 隔离）
 * 6. 词库走云端：新建集合 word_library，权限设为「所有用户可读，仅创建者可写」，
 *    再用 tools/export_cloud_words.py 生成的 JSON 导入数据
 */
export const CLOUD_ENV_ID = 'cloud1-d4gda1doc74a9ff54';

// 词库数据所在的云数据库集合名
export const WORD_LIBRARY_COLLECTION = 'word_library';

export function isCloudConfigured(): boolean {
  return Boolean(CLOUD_ENV_ID);
}

// 仅判断当前环境与云 SDK 是否可用，不代表已初始化并验证通过；
// 「已验证可用」请看 cloudSync 的 isCloudVerified()
declare const wx: any;
export function cloudReady(): boolean {
  return (
    process.env.TARO_ENV === 'weapp' &&
    Boolean(CLOUD_ENV_ID) &&
    typeof wx !== 'undefined' &&
    Boolean(wx.cloud)
  );
}
