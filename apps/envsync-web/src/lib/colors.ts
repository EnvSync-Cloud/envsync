export const COLORS = [
  ["#ef4444", "Red"],
  ["#f97316", "Orange"],
  ["#eab308", "Yellow"],
  ["#22c55e", "Green"],
  ["#06b6d4", "Cyan"],
  ["#3b82f6", "Blue"],
  ["#6366f1", "Indigo"],
  ["#8b5cf6", "Purple"],
  ["#ec4899", "Pink"],
  ["#f59e0b", "Amber"],
] as const;

export const freeColor = (used: { color: string }[]) =>
  COLORS.find(([color]) => !used.some((one) => one.color === color))?.[0] ?? COLORS[0][0];
