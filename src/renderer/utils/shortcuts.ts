/**
 * 全局快捷键工具：键盘事件 → 规范组合键字符串（如 Ctrl+Shift+K）。
 * 使用 e.code 记录物理按键，避免 Shift / 输入法 / 符号键导致字符变化。
 */

const CODE_TOKEN_MAP: Record<string, string> = {
  Comma: ',',
  Period: '.',
  Slash: '/',
  Semicolon: ';',
  Quote: "'",
  BracketLeft: '[',
  BracketRight: ']',
  Backquote: '`',
  Minus: '-',
  Equal: '=',
  Backslash: '\\',
  Space: 'Space',
  Enter: 'Enter',
  NumpadEnter: 'Enter',
  Tab: 'Tab',
  Escape: 'Escape',
  Backspace: 'Backspace',
  Delete: 'Delete',
  Insert: 'Insert',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  NumpadAdd: 'Num+',
  NumpadSubtract: 'Num-',
  NumpadMultiply: 'Num*',
  NumpadDivide: 'Num/',
  NumpadDecimal: 'Num.'
};

const MODIFIER_KEYS = new Set([
  'Control',
  'Shift',
  'Alt',
  'Meta',
  'AltGraph',
  'CapsLock',
  'OS',
  'ContextMenu'
]);

export interface ShortcutKeyEventLike {
  code?: string;
  key?: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
}

export interface ShortcutFromEvent {
  /** 规范组合键字符串；无效时为 undefined */
  combo?: string;
  /** 仅按下了修饰键，等待继续按主键 */
  modifierOnly: boolean;
  /** 合法快捷键：包含 Ctrl / Alt / Meta，或为 F1–F12（可带 Shift） */
  valid: boolean;
}

export function tokenFromCode(code: string | undefined, key?: string): string | null {
  const c = String(code || '');
  if (/^Key[A-Z]$/.test(c)) return c.slice(3);
  if (/^Digit[0-9]$/.test(c)) return c.slice(5);
  if (/^F([1-9]|1[0-2])$/.test(c)) return c;
  if (/^Numpad[0-9]$/.test(c)) return `Num${c.slice(6)}`;
  if (CODE_TOKEN_MAP[c]) return CODE_TOKEN_MAP[c];
  if (key && key.length === 1) return key.toUpperCase();
  return null;
}

export function shortcutFromKeyboardEvent(e: ShortcutKeyEventLike): ShortcutFromEvent {
  const modifiers: string[] = [];
  if (e.ctrlKey) modifiers.push('Ctrl');
  if (e.altKey) modifiers.push('Alt');
  if (e.shiftKey) modifiers.push('Shift');
  if (e.metaKey) modifiers.push('Meta');

  if (e.key && MODIFIER_KEYS.has(e.key)) {
    return { modifierOnly: true, valid: false };
  }
  const token = tokenFromCode(e.code, e.key);
  if (!token) {
    return { modifierOnly: false, valid: false };
  }
  const isFunctionKey = /^F([1-9]|1[0-2])$/.test(token);
  const hasPrimaryModifier = e.ctrlKey || e.altKey || e.metaKey;
  if (!hasPrimaryModifier && !isFunctionKey) {
    return { modifierOnly: false, valid: false, combo: undefined };
  }
  const combo = [...modifiers, token].join('+');
  return { combo, modifierOnly: false, valid: true };
}

/** 显示为带空格的键帽序列，如 ["Ctrl","Shift","K"] */
export function formatShortcutParts(combo: string): string[] {
  if (!combo) return [];
  return combo.split('+').map((part) => (part === 'Meta' ? 'Win' : part));
}

export function formatShortcutCombo(combo: string): string {
  return formatShortcutParts(combo).join(' + ');
}