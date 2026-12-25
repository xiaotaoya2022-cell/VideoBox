import { useEffect, useState } from 'react';

/** 读取全局减弱动态效果状态（由 ThemeProvider 写入 data-vb-reduce-motion）。 */
export function isReduceMotionActive(): boolean {
  try {
    return document.documentElement.dataset.vbReduceMotion === 'true';
  } catch {
    return false;
  }
}

export function useReduceMotion(): boolean {
  const [active, setActive] = useState<boolean>(() => isReduceMotionActive());
  useEffect(() => {
    const read = (): void => setActive(isReduceMotionActive());
    read();
    const obs = new MutationObserver(read);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-vb-reduce-motion'] });
    return () => obs.disconnect();
  }, []);
  return active;
}