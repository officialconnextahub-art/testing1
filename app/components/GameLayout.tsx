import { ReactNode, useEffect, useRef, useState } from 'react';
import { ArrowLeft, X } from 'lucide-react';
import { Link, useNavigate } from 'react-router';
import { playSound } from '../utils/sound';

type GameLayoutProps = {
  title: string;
  subtitle?: string | null;
  onBack?: () => void;
  rightActionLabel?: string;
  rightActionIcon?: ReactNode;
  onRightAction?: () => void;
  children: ReactNode;
};

export function GameLayout({ title, subtitle, onBack, rightActionLabel, rightActionIcon, onRightAction, children }: GameLayoutProps) {
  const navigate = useNavigate();
  const [xpPopupText, setXpPopupText] = useState('');
  const xpTimerRef = useRef<number | null>(null);
  const handleClickCapture = (event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;
    if (target.closest('button')) playSound('tap');
  };

  useEffect(() => {
    const onAward = (event: Event) => {
      const custom = event as CustomEvent<{ amount?: number }>;
      const amount = Number(custom?.detail?.amount || 0);
      if (!amount) return;
      setXpPopupText(`+${amount} XP`);
      if (xpTimerRef.current) window.clearTimeout(xpTimerRef.current);
      xpTimerRef.current = window.setTimeout(() => setXpPopupText(''), 1500);
    };
    window.addEventListener('connexta:xp-awarded', onAward as EventListener);
    return () => {
      window.removeEventListener('connexta:xp-awarded', onAward as EventListener);
      if (xpTimerRef.current) window.clearTimeout(xpTimerRef.current);
    };
  }, []);

  return (
    <div className="mobile-ui-shift game-ui-theme h-full bg-gray-950 overflow-hidden flex flex-col min-h-0" onClickCapture={handleClickCapture}>
      <div className="game-screen-enter max-w-6xl w-full mx-auto p-4 lg:p-6 flex-1 min-h-0 flex flex-col gap-4">
        <div className="result-pop bg-gray-900 border border-gray-800 rounded-xl px-3 py-3 lg:px-4 lg:py-4 flex items-center justify-between">
          {onBack ? (
            <button type="button" onClick={onBack} className="ui-pressable flex items-center gap-2 text-gray-300 hover:text-white transition-colors">
              <ArrowLeft className="w-4 h-4" />
              <span>Back</span>
            </button>
          ) : (
            <Link to="/games" className="ui-pressable flex items-center gap-2 text-gray-300 hover:text-white transition-colors">
              <ArrowLeft className="w-4 h-4" />
              <span>Back</span>
            </Link>
          )}
          <div className="text-center">
            <h1 className="text-lg lg:text-xl font-bold">{title}</h1>
            {subtitle && <p className="text-xs text-gray-400">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onRightAction ?? (() => navigate('/games'))}
            className="ui-pressable flex items-center gap-2 text-gray-300 hover:text-white transition-colors"
          >
            {rightActionIcon ?? <X className="w-4 h-4" />}
            <span>{rightActionLabel ?? 'Exit'}</span>
          </button>
        </div>

        <div className="result-pop bg-gray-900 border border-gray-800 rounded-xl p-3 lg:p-4 flex-1 min-h-0 overflow-hidden">
          {children}
        </div>
      </div>
      {!!xpPopupText && (
        <div className="fixed top-20 right-4 z-[9999] pointer-events-none">
          <div className="center-message-anim px-3 py-2 rounded-lg border border-green-400/40 bg-gray-900/90 text-sm font-semibold text-green-300 shadow-[0_0_14px_rgba(74,222,128,0.3)]">
            {xpPopupText}
          </div>
        </div>
      )}
    </div>
  );
}
