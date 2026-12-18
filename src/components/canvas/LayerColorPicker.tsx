import { useEffect, useRef } from 'react';
import { toHex6 } from '../../core/layers';
import { useLineageStore } from '../../store/useLineageStore';

interface LayerColorPickerProps {
  layer: string;
  label: string;
  color: string;
  small?: boolean;
}

export function LayerColorPicker({ layer, label, color, small }: LayerColorPickerProps) {
  const input = useRef<HTMLInputElement>(null);
  const disabled = useLineageStore(s => Boolean(s.diffState));

  useEffect(() => {
    input.current!.value = toHex6(color);
  }, [color]);

  useEffect(() => {
    // The native change event commits once when the user finishes picking.
    // React's onChange also fires for each intermediate drag in the picker.
    const picker = input.current!;
    const commit = () => useLineageStore.getState().setLayerColor(layer, picker.value);
    picker.addEventListener('change', commit);
    return () => picker.removeEventListener('change', commit);
  }, [layer]);

  return (
    <label
      className={`relative shrink-0 rounded-full border border-[var(--border-strong)] focus-within:ring-2 focus-within:ring-[var(--accent)] ${small ? 'h-2 w-2' : 'h-5 w-5'}`}
      style={{ backgroundColor: color }}
      title={disabled ? 'Exit diff to edit colors' : `Click to customize ${label} layer color`}
      onClick={e => e.stopPropagation()}
    >
      <input
        ref={input}
        type="color"
        disabled={disabled}
        aria-label={`${label} layer color`}
        defaultValue={toHex6(color)}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-default"
      />
    </label>
  );
}
