/**
 * 手写识词服务地址
 *
 * 本地开发：
 *   1. 在 模型移交/代码 目录启动服务：
 *      D:\Miniconda2\envs\skl_env\python.exe serve.py
 *   2. 微信开发者工具「详情 → 本地设置」勾选「不校验合法域名…」
 *      （本机已写入 project.private.config.json，换电脑需重新勾选）
 *
 * 真机预览：
 *   1. 电脑与手机连同一 Wi-Fi，服务改为 serve.py --host 0.0.0.0
 *   2. 把下面的地址临时改成电脑局域网 IP（启动服务时会打印），如 http://192.168.1.20:8765
 *
 * 部署到云端后：
 *   把下面的地址改成云托管的 HTTPS 域名，并在小程序后台配置 request / uploadFile 合法域名
 */
// 默认本机地址，不要把个人局域网 IP 提交到仓库
export const OCR_API_BASE = 'http://127.0.0.1:8765';
export const OCR_PAGE_ENDPOINT = `${OCR_API_BASE}/api/page-ocr`;
export const OCR_HEALTH_ENDPOINT = `${OCR_API_BASE}/api/health`;
