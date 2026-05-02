import React from 'react';
import { useNavigate } from 'react-router';

export type GameModeSelectorProps = {
  gameTitle?: string;
  /** Random opponent */
  onPlayRandom: () => void;
  disabled?: boolean;
};

export function GameModeSelector({
  gameTitle,
  onPlayRandom,
  disabled = false,
}: GameModeSelectorProps) {
  const navigate = useNavigate();
  const lastTouchAtRef = React.useRef(0);

  const triggerRandom = () => {
    if (disabled) return;
    onPlayRandom();
  };

  const navigateToPlayWithFriend = () => {
    if (disabled) return;
    navigate('/play-with-friend');
  };

  const handleTouchEnd = (event: React.TouchEvent<HTMLButtonElement>, mode: 'random' | 'friends') => {
    event.preventDefault();
    lastTouchAtRef.current = Date.now();
    if (mode === 'random') triggerRandom();
    else navigateToPlayWithFriend();
  };

  const handleClick = (event: React.MouseEvent<HTMLButtonElement>, mode: 'random' | 'friends') => {
    if (event.detail !== 0 && Date.now() - lastTouchAtRef.current < 450) return;
    if (mode === 'random') triggerRandom();
    else navigateToPlayWithFriend();
  };

  return (
    <div className="screen-enter-200 h-full min-h-0 flex items-center justify-center">
      <div className="w-full max-w-xl rounded-2xl border border-gray-800 bg-gradient-to-b from-gray-900/80 to-gray-950/70 p-6">
        <h2 className="text-2xl font-bold text-white text-center">Choose Your Mode</h2>
        {gameTitle ? <p className="text-sm text-gray-400 text-center mt-1">{gameTitle}</p> : null}

        <div className="mt-6 grid gap-3 sm:grid-cols-2">
          <button
            type="button"
            disabled={disabled}
            onTouchEnd={(event) => handleTouchEnd(event, 'random')}
            onClick={(event) => handleClick(event, 'random')}
            className="rounded-2xl border border-pink-500/35 bg-gradient-to-br from-pink-600/20 to-purple-600/20 px-4 py-4 text-left text-white shadow-[0_0_14px_rgba(236,72,153,0.14)] transition-all duration-200 hover:border-pink-400/60 active:scale-95 disabled:opacity-50"
          >
            <div className="text-sm font-semibold">Play with Random</div>
            <div className="text-xs text-gray-300 mt-1">Find any online opponent</div>
          </button>

          <button
            type="button"
            disabled={disabled}
            onTouchEnd={(event) => handleTouchEnd(event, 'friends')}
            onClick={(event) => handleClick(event, 'friends')}
            className="rounded-2xl border border-blue-500/35 bg-gradient-to-br from-blue-600/20 to-cyan-600/20 px-4 py-4 text-left text-white shadow-[0_0_14px_rgba(59,130,246,0.14)] transition-all duration-200 hover:border-blue-400/60 active:scale-95 disabled:opacity-50"
          >
            <div className="text-sm font-semibold">Play with Friends</div>
            <div className="text-xs text-gray-300 mt-1">Room-based play with friends</div>
          </button>
        </div>
      </div>
    </div>
  );
}
