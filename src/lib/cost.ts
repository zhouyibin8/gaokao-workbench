/**
 * 费用估算（元）。DeepSeek 官方价格（2026-12，元/百万 tokens，高峰时段）：
 * deepseek-flash 输入缓存命中 0.04、未命中 2、输出 8；空闲时段半价。
 * 高峰：北京时间周一至周五 9:00-12:00、14:00-18:00（不含法定节假日，这里不识别节假日，按高峰算，偏保守）。
 */
import type { UsageLog } from './db';

export interface Price {
  hit: number;
  miss: number;
  out: number;
  /** 空闲时段是否半价 */
  offPeakHalf: boolean;
}

export const DEFAULT_PRICES: Record<string, Price> = {
  'deepseek-flash': { hit: 0.04, miss: 2, out: 8, offPeakHalf: true },
  'deepseek-v4-pro': { hit: 0.3, miss: 9, out: 27, offPeakHalf: true },
};

export function isDeepSeekPeak(at: number): boolean {
  const bj = new Date(at + 8 * 3600 * 1000); // 转成北京时间后用 UTC 字段读
  const wd = bj.getUTCDay();
  if (wd === 0 || wd === 6) return false;
  const h = bj.getUTCHours() + bj.getUTCMinutes() / 60;
  return (h >= 9 && h < 12) || (h >= 14 && h < 18);
}

export function costOf(u: Pick<UsageLog, 'at' | 'model' | 'inTokens' | 'outTokens' | 'cacheHitTokens'>, prices = DEFAULT_PRICES): number | null {
  const p = prices[u.model];
  if (!p) return null;
  const hit = Math.min(u.cacheHitTokens || 0, u.inTokens);
  const miss = Math.max(0, u.inTokens - hit);
  const yuan = (hit * p.hit + miss * p.miss + Math.max(0, u.outTokens) * p.out) / 1e6;
  return p.offPeakHalf && !isDeepSeekPeak(u.at) ? yuan / 2 : yuan;
}
