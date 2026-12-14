import { RotateCcw, UserRound } from 'lucide-react';
import { t } from '../i18n';
import { defaultLoveName, defaultManagerName } from '../shared/manager';
import { usePlayerName } from './usePlayerName';
import './player-name.css';

export function PlayerNameField({ love }: { love: boolean }) {
  const [value, setPlayerName] = usePlayerName(love);
  const label = t('玩家姓名');
  const reset = t('恢复默认玩家姓名');
  return (
    <div className="replay-player-name">
      <UserRound size={16} aria-hidden="true" />
      <input
        type="text"
        aria-label={label}
        title={label}
        placeholder={love ? defaultLoveName : defaultManagerName}
        autoComplete="off"
        value={value}
        onChange={(event) => setPlayerName(event.target.value)}
        onBlur={(event) => setPlayerName(event.target.value.trim())}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur();
        }}
      />
      <button
        type="button"
        aria-label={reset}
        title={reset}
        disabled={!value}
        onClick={() => setPlayerName('')}
      >
        <RotateCcw size={15} aria-hidden="true" />
      </button>
    </div>
  );
}
