/**
 * @prompt ping
 * @version 1
 * 连通性测试，只要求模型回一个固定 JSON。
 */
export const VERSION = 1;
export const SYSTEM = '你是连通性测试助手。只输出 JSON，不要输出其他文字。';
export const USER = '请输出 {"ok":true,"msg":"你好"}';
export const USER_IMAGE = '图片里是什么颜色？只输出 JSON：{"color":"颜色的中文名"}';
export const USER_LONG = '请写一段约 600 字的说明文，介绍细胞膜的结构和功能。直接输出正文，不要 JSON。';
