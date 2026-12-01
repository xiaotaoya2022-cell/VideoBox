/**
 * 引擎统一接口（《实施规范》§4）。
 */
import type { ParseResult, Variant } from '../../shared/types';

export interface ParseCtx {
  /** 代理地址（manual 模式） */
  proxy?: string;
  /** 按域名匹配的 Cookie（domain -> cookie string） */
  cookies?: Record<string, string>;
}

export interface Engine {
  id: string;
  match(url: string): boolean;
  parse(url: string, ctx: ParseCtx): Promise<ParseResult>;
}

export function variantWithEngine(v: Variant): Variant {
  return v;
}
