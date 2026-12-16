'use client';

import { useRef, type KeyboardEvent } from 'react';

interface Props<T extends string> {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  /** The caller's look: the group and each option. The selected option has `aria-checked="true"`. */
  classNames: { group: string; option: string };
}

/** A radiogroup with one tab stop; arrow keys move and select. */
export function Segmented<T extends string>({ label, value, options, onChange, classNames }: Props<T>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  function onKeyDown(event: KeyboardEvent, index: number) {
    const last = options.length - 1;
    const next = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? Math.min(last, index + 1)
      : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? Math.max(0, index - 1)
        : event.key === 'Home' ? 0 : event.key === 'End' ? last : null;
    if (next == null) return;
    event.preventDefault();
    onChange(options[next].value);
    refs.current[next]?.focus();
  }

  return <div className={classNames.group} role="radiogroup" aria-label={label}>
    {options.map((option, index) => <button
      key={option.value}
      ref={node => { refs.current[index] = node; }}
      className={classNames.option}
      type="button"
      role="radio"
      aria-checked={value === option.value}
      tabIndex={value === option.value ? 0 : -1}
      onClick={() => onChange(option.value)}
      onKeyDown={event => onKeyDown(event, index)}
    >{option.label}</button>)}
  </div>;
}
