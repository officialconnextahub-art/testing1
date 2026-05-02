import React from 'react';

type CategoryCardProps = {
  label: string;
  selected: boolean;
  onClick: () => void;
};

export function CategoryCard({ label, selected, onClick }: CategoryCardProps) {
  const lastTouchAtRef = React.useRef(0);

  const handleTouchEnd = (event: React.TouchEvent<HTMLButtonElement>) => {
    event.preventDefault();
    lastTouchAtRef.current = Date.now();
    onClick();
  };

  const handleClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (event.detail !== 0 && Date.now() - lastTouchAtRef.current < 450) return;
    onClick();
  };

  return (
    <button
      type="button"
      onTouchEnd={handleTouchEnd}
      onClick={handleClick}
      className={`category-card ${selected ? 'selected' : ''}`}
    >
      {label}
    </button>
  );
}
