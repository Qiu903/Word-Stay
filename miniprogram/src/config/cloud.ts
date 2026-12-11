/**
 * 微信云开发环境配置
 *
 * 使用步骤：
 * 1. 用正式 AppID 注册小程序（游客模式不支持云开发）
 * 2. 微信开发者工具 → 云开发 → 创建环境，复制环境 ID
 * 3. 把环境 ID 填到下面的 CLOUD_ENV_ID
 * 4. 在云数据库新建集合 user_state，权限设为「仅创建者可读写」
 */
export const CLOUD_ENV_ID = '';

export function isCloudConfigured(): boolean {
  return Boolean(CLOUD_ENV_ID);
}
