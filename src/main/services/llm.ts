/**
 * LLM 服务（M6-3）：OpenAI 兼容 chat/completions（用户自配 baseUrl+key+model）。
 * 用途：视频总结 / 字幕翻译 / 问答。Key 不入库日志、不回传第三方。
 */
import { getSettings } from './settings';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export class LlmError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

interface ChatOptions {
  temperature?: number;
  maxTokens?: number;
}

async function chatComplete(messages: ChatMessage[], opts: ChatOptions = {}): Promise<string> {
  const s = getSettings();
  if (!s.llmBaseUrl || !s.llmApiKey || !s.llmModel) {
    throw new LlmError('llm_not_configured', '请先在设置页配置 LLM（接口地址 / API Key / 模型名）');
  }
  const url = s.llmBaseUrl.replace(/\/+$/, '') + '/chat/completions';
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 120000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + s.llmApiKey
      },
      body: JSON.stringify({
        model: s.llmModel,
        messages,
        temperature: opts.temperature ?? 0.3,
        max_tokens: opts.maxTokens ?? 2048
      }),
      signal: ctrl.signal
    });
    if (!res.ok) {
      const t = await res.text();
      throw new LlmError('llm_bad_status', 'LLM 接口 HTTP ' + res.status + ': ' + t.slice(0, 300));
    }
    const j = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = j.choices?.[0]?.message?.content;
    if (!content) throw new LlmError('llm_empty', 'LLM 返回为空');
    return content;
  } finally {
    clearTimeout(timer);
  }
}

const SUMMARIZE_PROMPT = `你是一名专业的视频内容分析师。基于给出的视频字幕/转写文本，输出一份中文 Markdown 总结，包含：
## 内容概要（3-5 句）
## 关键要点（列表，最多 8 条）
## 章节时间线（若文本含时间信息则按时间列出；否则省略本节）`;

/** 视频总结：字幕/转写文本 → Markdown */
export async function summarizeTranscript(text: string): Promise<string> {
  const clipped = text.slice(0, 24000);
  return chatComplete([
    { role: 'system', content: SUMMARIZE_PROMPT },
    { role: 'user', content: clipped }
  ]);
}

/** 翻译为中文 */
export async function translateToChinese(text: string): Promise<string> {
  const clipped = text.slice(0, 24000);
  return chatComplete([
    { role: 'system', content: '你是专业翻译。将用户给出的内容翻译为简体中文，保持原意与分段，不要添加解释。' },
    { role: 'user', content: clipped }
  ]);
}

/** 针对文本的多轮问答 */
export async function chatAbout(history: ChatMessage[]): Promise<string> {
  return chatComplete(history.slice(-12), { temperature: 0.4 });
}
