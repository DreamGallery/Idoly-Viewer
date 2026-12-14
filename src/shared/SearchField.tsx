import { useRef, type InputHTMLAttributes } from 'react';
import { Search, X } from 'lucide-react';

type Props = {
  className?: string;
  label: string;
  clearLabel: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
} & Pick<InputHTMLAttributes<HTMLInputElement>, 'onCompositionStart' | 'onCompositionEnd' | 'onKeyDown'>;

export default function SearchField({
  label, clearLabel, placeholder, value, onChange, className = '', onKeyDown, ...composition
}: Props) {
  const input = useRef<HTMLInputElement>(null);
  function clear() {
    input.current?.focus({ preventScroll: true });
    onChange('');
  }
  return <div className={`search ${className}`.trim()}>
    <label>
      <Search size={18} aria-hidden="true" />
      <input {...composition} ref={input} type="search" enterKeyHint="search"
        aria-label={label} placeholder={placeholder} value={value}
        onChange={event => onChange(event.target.value)}
        onKeyDown={event => {
          onKeyDown?.(event);
          if (event.defaultPrevented || event.key !== 'Escape' || !value ||
              event.nativeEvent.isComposing || event.keyCode === 229) return;
          event.preventDefault();
          event.stopPropagation();
          clear();
        }} />
    </label>
    {value && <button type="button" className="search-clear" aria-label={clearLabel} onClick={clear}><X size={16} aria-hidden="true" /></button>}
  </div>;
}
