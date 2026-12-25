import { useEffect, useRef, useState } from 'react';
import { formatShortcutParts, shortcutFromKeyboardEvent } from '../utils/shortcuts';

interface ShortcutRecorderProps {
  actionId: string;
  value: string;
  onCommit: (combo: string) => void;
  /** 返回冲突项名称；无冲突返回 null */
  checkConflict: (combo: string) => string | null;
}

/**
 * 键入式快捷键录入器：
 * 点击后进入录制态，直接按下组合键即可写入；Esc 取消，点击外部取消。
 * 录制期间通过 window capture 阶段拦截键盘，避免触发既有全局快捷键。
 */
export default function ShortcutRecorder({ actionId, value, onCommit, checkConflict }: ShortcutRecorderProps) {
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState('');
  const [heldModifiers, setHeldModifiers] = useState('');
  const wrapRef = useRef<HTMLDivElement>(null);
  const checkRef = useRef(checkConflict);
  const commitRef = useRef(onCommit);
  checkRef.current = checkConflict;
  commitRef.current = onCommit;

  useEffect(() => {
    if (!recording) return;
    const onKeyDown = (e: KeyboardEvent): void => {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      if (e.repeat) return;
      if (e.key === 'Escape') {
        setRecording(false);
        setError('');
        setHeldModifiers('');
        return;
      }
      const parsed = shortcutFromKeyboardEvent(e);
      if (parsed.modifierOnly) {
        const mods: string[] = [];
        if (e.ctrlKey) mods.push('Ctrl');
        if (e.altKey) mods.push('Alt');
        if (e.shiftKey) mods.push('Shift');
        if (e.metaKey) mods.push('Win');
        setHeldModifiers(mods.join(' + '));
        return;
      }
      setHeldModifiers('');
      if (!parsed.valid || !parsed.combo) {
        setError('需包含 Ctrl / Alt / Win 或使用 F1–F12');
        return;
      }
      const conflict = checkRef.current(parsed.combo);
      if (conflict) {
        setError(`与「${conflict}」冲突，请换一个组合键`);
        return;
      }
      setError('');
      setRecording(false);
      commitRef.current(parsed.combo);
    };
    const onPointerDown = (e: PointerEvent): void => {
      if (wrapRef.current && e.target instanceof Node && !wrapRef.current.contains(e.target)) {
        setRecording(false);
        setError('');
        setHeldModifiers('');
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [recording]);

  const parts = formatShortcutParts(value);

  return (
    <div className="sg-shortcut-capture" ref={wrapRef} data-shortcut-recording={recording ? 'true' : undefined}>
      <button
        type="button"
        className={`sg-shortcut-recorder ${recording ? 'recording' : ''}`}
        data-testid={`shortcut-recorder-${actionId}`}
        aria-label={recording ? '正在录入快捷键，按 Esc 取消' : '点击录入快捷键'}
        onClick={() => {
          setRecording(true);
          setError('');
          setHeldModifiers('');
        }}
      >
        {recording ? (
          <span className="sg-shortcut-recording-text">
            {heldModifiers ? `${heldModifiers} + …` : '请按下组合键…'}
          </span>
        ) : parts.length > 0 ? (
          parts.map((part, idx) => (
            <span key={`${part}-${idx}`} className="sg-shortcut-part">
              {idx > 0 && <span className="sg-shortcut-plus">+</span>}
              <kbd>{part}</kbd>
            </span>
          ))
        ) : (
          <span className="sg-shortcut-placeholder">未设置 · 点击录入</span>
        )}
      </button>
      {error && (
        <div className="sg-shortcut-error" data-testid={`shortcut-error-${actionId}`}>
          {error}
        </div>
      )}
    </div>
  );
}