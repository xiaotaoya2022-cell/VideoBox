/**
 * 解析冲击波状态机缓动曲线。
 *
 * 参考设计稿中的橙色时间曲线（top / time）：起手极快、随后以指数方式渐近贴近上限。
 * 对参考图曲线像素拟合得到一阶衰减速率 k ≈ 6.1：
 *   p(u) = (1 - e^(-k·u)) / (1 - e^(-k))，u ∈ [0, 1]
 * 归一化后 p(0)=0、p(1)=1，保证状态机完整走完一轮；k 越大前段越迅猛、后段越绵长。
 */
export const SHOCKWAVE_DURATION_MS = 1200;
export const SHOCKWAVE_CURVE_K = 6.1;

const CURVE_DEN = 1 - Math.exp(-SHOCKWAVE_CURVE_K);

export function shockwaveEase(raw: number): number {
  const u = Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : 0;
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  return (1 - Math.exp(-SHOCKWAVE_CURVE_K * u)) / CURVE_DEN;
}