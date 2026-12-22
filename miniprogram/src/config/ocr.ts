/**
 * 手写识词服务配置
 *
 * 只保留一条通道：微信云托管免域名调用（wx.cloud.callContainer）。
 *   - 属于微信官方能力，不需要在小程序后台配置服务器域名；
 *   - 云托管网关会注入调用者身份（X-WX-OPENID），服务端据此做用户级限流与任务归属校验；
 *   - 要求云托管服务建在与 CLOUD_ENV_ID 相同的云开发环境里。
 *
 * 安全约定：小程序端不再保存任何共享密钥。以前写在这里的 OCR_API_TOKEN 已经随代码包
 * 公开，必须在云托管控制台轮换（换成一个新值、仅放在服务端环境变量里），
 * 新版本小程序不会再发送这个请求头。
 *
 * 本地开发：服务端用 OCR_DEV_ALLOW_ANONYMOUS=1 启动后，可在 H5/开发者工具通过
 * http://127.0.0.1:8765 自测；小程序正式构建只走云托管通道。
 */
import { CLOUD_ENV_ID } from './cloud';

// 微信云托管调用配置：环境 ID 复用云开发环境，服务名与控制台创建的服务一致
export const OCR_CLOUD_ENV = CLOUD_ENV_ID;
export const OCR_CLOUD_SERVICE = 'cizhuhui-ocr';
