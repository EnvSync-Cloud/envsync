import { useId } from "react";

import { COLORS } from "@/lib/colors";

type ColorsProps = {
  value: string;
  onPick: (color: string) => void;
  options?: readonly (readonly [color: string, name: string])[];
};

export function Colors({ value, onPick, options = COLORS }: ColorsProps) {
  const group = useId();
  return (
    <div className="colors" role="radiogroup" aria-label="Color">
      {options.map(([color, name]) => (
        <label key={color} title={name} style={{ "--c": color } as object}>
          <input
            type="radio"
            name={group}
            checked={value === color}
            onChange={() => onPick(color)}
            aria-label={name}
          />
        </label>
      ))}
    </div>
  );
}
