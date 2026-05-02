import { useEffect, useState } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import { isSoundEnabled, playSound, setSoundEnabledStorage } from '../utils/sound';

type SoundToggleProps = {
  showLabel?: boolean;
  compact?: boolean;
  className?: string;
};

export function SoundToggle({ showLabel = false, compact = false, className = '' }: SoundToggleProps) {
  const [enabled, setEnabled] = useState(isSoundEnabled());

  useEffect(() => {
    setEnabled(isSoundEnabled());
  }, []);

  const onToggle = () => {
    const next = !enabled;
    setSoundEnabledStorage(next);
    setEnabled(next);
    if (next) {
      playSound('tap');
    }
  };

  const baseClass =
    `inline-flex items-center justify-center gap-2 rounded-lg border border-gray-700 bg-gray-900 text-sm transition-colors hover:border-pink-500/50 ${
      compact ? 'w-10 h-10 px-0' : 'px-3 py-2'
    } ${className}`.trim();

  return (
    <button
      type="button"
      onClick={onToggle}
      className={baseClass}
      aria-label={enabled ? 'Disable sound' : 'Enable sound'}
      title={enabled ? 'Sound On' : 'Sound Off'}
    >
      {enabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
      {showLabel ? `Sound: ${enabled ? 'On' : 'Off'}` : null}
    </button>
  );
}