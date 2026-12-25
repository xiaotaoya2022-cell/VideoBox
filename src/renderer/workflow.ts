/**
 * 三阶段工作流信息架构（第一性原理：采集 → 处理 → 产出）
 * 导航、常驻工作流侧栏、命令面板分组共用同一份事实源。
 */
import type { SpaceId } from './theme';

export type WorkflowPhaseId = 'collect' | 'process' | 'produce';

export interface WorkflowPhase {
  id: WorkflowPhaseId;
  zh: string;
  en: string;
  captionZh: string;
  captionEn: string;
  spaces: SpaceId[];
  accent: string;
}

export const WORKFLOW_PHASES: WorkflowPhase[] = [
  {
    id: 'collect',
    zh: '采集',
    en: 'Collect',
    captionZh: '解析 · 下载 · 浏览',
    captionEn: 'Parse, download, browse',
    spaces: ['home', 'downloader'],
    accent: 'var(--vb-brand-primary, #2563EB)'
  },
  {
    id: 'process',
    zh: '处理',
    en: 'Process',
    captionZh: '总结 · 字幕 · 音视频 · 图片',
    captionEn: 'Summarize, subtitle, transform',
    spaces: ['summary', 'subtitle', 'avtools', 'imagetools'],
    accent: 'var(--vb-brand-ai, #7C3AED)'
  },
  {
    id: 'produce',
    zh: '产出',
    en: 'Produce',
    captionZh: '文案 · 素材资产',
    captionEn: 'Copy & asset library',
    spaces: ['copywriting', 'assets'],
    accent: 'var(--vb-brand-success, #059669)'
  }
];

export const SYSTEM_SPACES: SpaceId[] = ['settings'];

export function phaseOfSpace(space: SpaceId): WorkflowPhaseId | null {
  for (const p of WORKFLOW_PHASES) {
    if (p.spaces.includes(space)) return p.id;
  }
  return null;
}

export function getPhase(id: WorkflowPhaseId): WorkflowPhase {
  return WORKFLOW_PHASES.find((p) => p.id === id) ?? WORKFLOW_PHASES[0];
}

export function phaseLabel(id: WorkflowPhaseId, lang: 'zh-CN' | 'en-US'): string {
  const p = getPhase(id);
  return lang === 'en-US' ? p.en : p.zh;
}