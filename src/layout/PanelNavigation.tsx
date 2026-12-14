import type { LucideIcon } from 'lucide-react';

export default function PanelNavigation<T extends string>({
  label,
  items,
  value,
  onChange,
}: {
  label: string;
  items: readonly [T, LucideIcon, string][];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <nav className="panel-navigation" aria-label={label}>
      {items.map(([id, Icon, name]) => (
        <button
          key={id}
          type="button"
          aria-current={value === id ? 'page' : undefined}
          onClick={() => onChange(id)}
        >
          <Icon size={17} aria-hidden="true" />
          {name}
        </button>
      ))}
    </nav>
  );
}
