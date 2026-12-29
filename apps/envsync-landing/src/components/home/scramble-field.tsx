import { useEffect, useRef } from "react";

import { onLookChange } from "@/lib/look";

const RAMP = [" ", "·", "·", ":", "=", "+", "x", "*", "0", "8", "#", "$"];
const COLUMN = 13;
const ROW = 20;
const TICK_MS = 70;
const GLOW_MS = 1300;
const POINTER_REACH = 84;

interface Cell {
  x: number;
  y: number;
  heavy: number;
  char: string;
  /** When it last changed, which decides how much it still glows. */
  at: number;
}

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const smooth = (value: number) => {
  const t = Math.min(1, Math.max(0, value));
  return t * t * (3 - 2 * t);
};

/** How dense the text is at a point: two banks beside the words, thinning towards them. */
function density(x: number, y: number, width: number, words: Box[], jitter: number) {
  const fromCenter = Math.abs(x - width / 2);
  const peak = Math.min(width / 2, 740);
  const waver = 0.82 + 0.18 * Math.sin(y / 71 + (x < width / 2 ? 0 : 2.4));
  let level =
    fromCenter > peak
      ? 1 - (fromCenter - peak) / (170 * waver)
      : 1 - (peak - fromCenter) / (Math.min(330, width * 0.21) * waver);
  for (const box of words) {
    const gap = Math.hypot(
      Math.max(box.left - x, 0, x - box.right),
      Math.max(box.top - y, 0, y - box.bottom),
    );
    level = Math.min(level, (gap - 26) / 90);
  }
  return level <= 0 ? 0 : Math.min(1, smooth(level) * (0.72 + jitter * 0.5));
}

function charFor(heavy: number, jitter: number) {
  if (heavy < 0.02) return " ";
  const step = Math.round(heavy * (RAMP.length - 1) + (jitter - 0.5) * 3);
  return RAMP[Math.max(1, Math.min(RAMP.length - 1, step))];
}

const pick = <T,>(list: T[]) => list[(Math.random() * list.length) | 0];

function run(canvas: HTMLCanvasElement) {
  const context = canvas.getContext("2d");
  if (!context) return () => {};
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  let cells: Cell[] = [];
  let glowing = new Set<Cell>();
  let colors = ["", ""];
  let timer: ReturnType<typeof setInterval> | undefined;
  let visible = false;
  let stopped = false;
  let pointer: { x: number; y: number } | undefined;

  const draw = (cell: Cell, now: number) => {
    const glow = still.matches ? 0 : Math.max(0, 1 - (now - cell.at) / GLOW_MS);
    context.clearRect(cell.x - COLUMN / 2, cell.y - ROW / 2, COLUMN, ROW);
    context.globalAlpha = 0.14 + cell.heavy * 0.3;
    context.fillStyle = colors[0];
    context.fillText(cell.char, cell.x, cell.y);
    if (!glow) return;
    context.globalAlpha = glow * (0.2 + cell.heavy * 0.35);
    context.fillStyle = colors[1];
    context.fillText(cell.char, cell.x, cell.y);
  };

  const change = (cell: Cell, now: number) => {
    cell.char = charFor(cell.heavy, Math.random());
    cell.at = now;
    glowing.add(cell);
  };

  const tick = () => {
    const now = performance.now();
    const changes = Math.max(1, Math.round(cells.length / 420));
    for (let i = 0; i < changes; i++) change(pick(cells), now);
    if (pointer) {
      const { x, y } = pointer;
      const near = cells.filter((cell) => Math.hypot(cell.x - x, cell.y - y) < POINTER_REACH);
      for (let i = 0; i < Math.min(2, near.length); i++) change(pick(near), now);
    }
    for (const cell of glowing) {
      draw(cell, now);
      if (now - cell.at > GLOW_MS) glowing.delete(cell);
    }
  };

  const schedule = () => {
    clearInterval(timer);
    if (visible && cells.length && !still.matches && !document.hidden) {
      timer = setInterval(tick, TICK_MS);
    }
  };

  const wordBoxes = (): Box[] => {
    const origin = canvas.getBoundingClientRect();
    const words = canvas.parentElement?.querySelectorAll("h1, [data-keep-clear]") ?? [];
    return [...words].map((element) => {
      // A range hugs the words. The element itself may be as wide as the page.
      const range = document.createRange();
      range.selectNodeContents(element);
      const box = range.getBoundingClientRect();
      return {
        left: box.left - origin.left,
        right: box.right - origin.left,
        top: box.top - origin.top,
        bottom: box.bottom - origin.top,
      };
    });
  };

  const layout = () => {
    const { clientWidth: width, clientHeight: height } = canvas;
    cells = [];
    glowing = new Set();
    if (width && height) {
      const ratio = Math.min(2, devicePixelRatio || 1);
      canvas.width = width * ratio;
      canvas.height = height * ratio;
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      const styles = getComputedStyle(canvas);
      context.font = `400 13px ${styles.getPropertyValue("--font-mono")}`;
      context.textAlign = "center";
      context.textBaseline = "middle";
      colors = ["--scramble", "--scramble-lit"].map((name) => styles.getPropertyValue(name).trim());
      const words = wordBoxes();
      for (let y = ROW / 2; y < height; y += ROW) {
        for (let x = COLUMN / 2; x < width; x += COLUMN) {
          const heavy = density(x, y, width, words, Math.random());
          if (heavy <= 0.02) continue;
          cells.push({ x, y, heavy, char: charFor(heavy, Math.random()), at: -GLOW_MS });
        }
      }
      for (const cell of cells) draw(cell, 0);
    }
    schedule();
  };

  const follow = (event: PointerEvent) => {
    if (!visible || event.pointerType !== "mouse") return;
    const box = canvas.getBoundingClientRect();
    pointer = { x: event.clientX - box.left, y: event.clientY - box.top };
  };

  const inView = new IntersectionObserver(([entry]) => {
    visible = Boolean(entry?.isIntersecting);
    schedule();
  });
  const resized = new ResizeObserver(layout);
  // The words are measured, so wait for the font that sets their size.
  void document.fonts.ready.then(() => {
    if (stopped) return;
    layout();
    resized.observe(canvas);
  });
  inView.observe(canvas);
  const stopLook = onLookChange(layout);
  still.addEventListener("change", layout);
  document.addEventListener("visibilitychange", schedule);
  addEventListener("pointermove", follow, { passive: true });

  return () => {
    stopped = true;
    clearInterval(timer);
    inView.disconnect();
    resized.disconnect();
    stopLook();
    still.removeEventListener("change", layout);
    document.removeEventListener("visibilitychange", schedule);
    removeEventListener("pointermove", follow);
  };
}

export function ScrambleField() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => (ref.current ? run(ref.current) : undefined), []);
  return <canvas ref={ref} className="scramble-field" aria-hidden="true" />;
}
