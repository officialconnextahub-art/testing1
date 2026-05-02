import React from 'react';
import { CategoryCard } from './CategoryCard';

type GameCategorySelectorProps = {
  title: 'Select Category' | 'Select Mood';
  options: string[];
  selectedOption: string | null;
  onSelect: (value: string) => void;
};

export function GameCategorySelector({ title, options, selectedOption, onSelect }: GameCategorySelectorProps) {
  return (
    <div className="screen-enter-200 w-full max-w-xl mx-auto text-center space-y-4">
      <h2 className="text-2xl font-bold">{title}</h2>
      <div className="category-grid">
        {options.map((category) => (
          <CategoryCard
            key={category}
            label={category}
            selected={selectedOption === category}
            onClick={() => onSelect(category)}
          />
        ))}
      </div>
    </div>
  );
}
