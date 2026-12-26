import { describe, expect, it } from 'vitest';
import { SHOCKWAVE_CURVE_K, shockwaveEase } from './shockwaveCurve';

describe('shockwaveEase（冲击波状态机曲线）', () => {
  it('端点严格为 0 且 1', () => {
    expect(shockwaveEase(0)).toBe(0);
    expect(shockwaveEase(1)).toBe(1);
    expect(shockwaveEase(-1)).toBe(0);
    expect(shockwaveEase(2)).toBe(1);
    expect(shockwaveEase(Number.NaN)).toBe(0);
  });

  it('单调递增且前段迅猛、后段渐近收敛（指数缓出）', () => {
    let prev = -1;
    for (let i = 0; i <= 100; i += 1) {
      const v = shockwaveEase(i / 100);
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
    // 参考图曲线：约 8% 时间已走完 ~40%，50% 时间达到 ~95%，后 50% 只走完剩余 ~5%
    expect(shockwaveEase(0.08)).toBeGreaterThan(0.36);
    expect(shockwaveEase(0.08)).toBeLessThan(0.46);
    expect(shockwaveEase(0.5)).toBeGreaterThan(0.93);
    expect(shockwaveEase(0.5)).toBeLessThan(0.97);
    expect(1 - shockwaveEase(0.5)).toBeLessThan(0.08);
  });

  it('曲线速率常数与参考图拟合值一致', () => {
    expect(SHOCKWAVE_CURVE_K).toBeCloseTo(6.1, 5);
  });
});