import { cx } from "@/lib/cx";

const TONES = {
  main: "bg-ink text-ground hover:bg-main-hover",
  go: "bg-accent text-on-accent hover:bg-accent-press",
  soft: "bg-raised text-ink hover:bg-soft-hover",
  /** Soft on top of a card, where the usual soft color would disappear. */
  key: "bg-key text-ink hover:bg-soft-hover",
  surface: "bg-surface text-ink hover:bg-soft-hover",
};

const SIZES = {
  lg: "min-h-12 px-6 text-[17px]",
  md: "min-h-10 px-4 text-[15px] pointer-coarse:min-h-11",
  sm: "min-h-8 px-3 text-[14px] pointer-coarse:min-h-11",
};

export function button(tone: keyof typeof TONES, size: keyof typeof SIZES = "md", extra?: string) {
  return cx(
    "inline-flex cursor-pointer items-center justify-center rounded-full font-medium whitespace-nowrap no-underline select-none [transition:transform_0.16s_var(--ease-quint),background-color_0.15s] active:transform-[scale(0.97)] disabled:cursor-default disabled:opacity-50",
    TONES[tone],
    SIZES[size],
    extra,
  );
}
