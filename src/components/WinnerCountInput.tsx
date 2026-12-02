import React, { useEffect, useState } from 'react';

interface WinnerCountInputProps {
  value: number;
  min?: number;
  max?: number;
  onChange: (value: number) => void;
  className?: string;
}

export const WinnerCountInput: React.FC<WinnerCountInputProps> = ({
  value,
  min = 1,
  max = 100,
  onChange,
  className = '',
}) => {
  const [localText, setLocalText] = useState<string>(() => String(value));

  useEffect(() => {
    setLocalText(String(value));
  }, [value]);

  const commitValue = (text: string) => {
    const trimmed = text.trim();
    if (trimmed === '') {
      setLocalText(String(value));
      return;
    }
    const parsed = parseInt(trimmed, 10);
    const valid = isNaN(parsed) ? value : Math.max(min, Math.min(max, parsed));
    setLocalText(String(valid));
    if (valid !== value) {
      onChange(valid);
    }
  };

  return (
    <input
      type="number"
      aria-label="Custom winners count"
      min={min}
      max={max}
      value={localText}
      onChange={(e) => {
        const raw = e.target.value;
        setLocalText(raw);
        const parsed = parseInt(raw.trim(), 10);
        if (!isNaN(parsed) && parsed >= min && parsed <= max) {
          onChange(parsed);
        }
      }}
      onBlur={() => commitValue(localText)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.currentTarget.blur();
        }
      }}
      placeholder={`${min}-${max}`}
      className={className}
    />
  );
};
