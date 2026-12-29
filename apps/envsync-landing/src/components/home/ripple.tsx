import { useEffect, useRef } from "react";

import { onLookChange } from "@/lib/look";

const CELL = 16;
const SQUARE = 12;
const SHADES = 28;
const WAVE_MS = 2600;
/** Cells a wave front travels each millisecond. */
const SPEED = 0.0105;

interface Drop {
  x: number;
  y: number;
  at: number;
  force: number;
}

function height(drops: Drop[], x: number, y: number, now: number) {
  let sum = 0;
  for (const drop of drops) {
    const age = now - drop.at;
    if (age <= 0 || age >= WAVE_MS) continue;
    const behind = age * SPEED - Math.hypot(x - drop.x, y - drop.y);
    // The front is steep and the tail is long, which is what makes it read as water.
    const front = Math.exp(-((behind / (behind < 0 ? 0.9 : 2.8)) ** 2));
    sum += front * drop.force * (1 - age / WAVE_MS) ** 1.3;
  }
  return Math.min(1, sum);
}

/** The same number for the same square every time, mostly small. */
function grain(x: number, y: number) {
  const noise = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return (noise - Math.floor(noise)) ** 3;
}

const toRgb = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
const blend = (from: number[], to: number[], share: number) =>
  from.map((value, i) => Math.round(value + (to[i] - value) * share));

function run(canvas: HTMLCanvasElement) {
  const context = canvas.getContext("2d");
  const shades = document.createElement("canvas");
  const shadeContext = shades.getContext("2d");
  if (!context || !shadeContext) return () => {};
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  let drops: Drop[] = [];
  let ratio = 1;
  let columns = 0;
  let rows = 0;
  let shown = new Uint8Array(0);
  let grains = new Float32Array(0);
  let frame = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let visible = false;
  let last = { x: -99, y: -99, at: 0 };

  const paint = (now: number, all = false) => {
    const size = CELL * ratio;
    for (let x = 0; x < columns; x++) {
      for (let y = 0; y < rows; y++) {
        const at = x * rows + y;
        const rest = grains[at] * 0.16;
        const level = rest + height(drops, x, y, now) * (0.72 + grain(y, x) * 0.28) * (1 - rest);
        const shade = Math.round(Math.min(1, level) * (SHADES - 1));
        if (!all && shade === shown[at]) continue;
        shown[at] = shade;
        context.clearRect(x * size, y * size, size, size);
        context.drawImage(shades, shade * size, 0, size, size, x * size, y * size, size, size);
      }
    }
  };

  const step = (now: number) => {
    drops = drops.filter((drop) => now - drop.at < WAVE_MS);
    paint(now);
    frame = drops.length && visible ? requestAnimationFrame(step) : 0;
  };

  const drop = (x: number, y: number, force: number) => {
    if (still.matches || !visible) return;
    drops = [...drops.slice(-5), { x, y, at: performance.now(), force }];
    frame ||= requestAnimationFrame(step);
  };

  const rain = () => {
    const middle = () => 0.3 + Math.random() * 0.4;
    drop(columns * middle(), rows * middle(), 0.95);
    timer = setTimeout(rain, 2300 + Math.random() * 900);
  };

  const repaint = () => {
    if (still.matches) drops = [{ x: columns / 2, y: rows / 2, at: 0, force: 1.5 }];
    paint(still.matches ? 800 : performance.now(), true);
  };

  /** Every shade is drawn once, then stamped. Drawing thousands of round squares each frame stutters. */
  const mixShades = () => {
    const styles = getComputedStyle(canvas);
    const [low, mid, lit] = ["--square", "--square-mid", "--square-lit"].map((name) =>
      toRgb(styles.getPropertyValue(name).trim()),
    );
    const size = CELL * ratio;
    shades.width = size * SHADES;
    shades.height = size;
    for (let i = 0; i < SHADES; i++) {
      const share = i / (SHADES - 1);
      const color =
        share < 0.55 ? blend(low, mid, share / 0.55) : blend(mid, lit, (share - 0.55) / 0.45);
      shadeContext.fillStyle = `rgb(${color})`;
      shadeContext.beginPath();
      shadeContext.roundRect(i * size, 0, SQUARE * ratio, SQUARE * ratio, 3.5 * ratio);
      shadeContext.fill();
    }
    repaint();
  };

  const layout = () => {
    ratio = (devicePixelRatio || 1) > 1 ? 2 : 1;
    columns = Math.ceil(canvas.clientWidth / CELL);
    rows = Math.ceil(canvas.clientHeight / CELL);
    canvas.width = canvas.clientWidth * ratio;
    canvas.height = canvas.clientHeight * ratio;
    shown = new Uint8Array(columns * rows);
    grains = new Float32Array(columns * rows);
    for (let x = 0; x < columns; x++) {
      for (let y = 0; y < rows; y++) grains[x * rows + y] = grain(x, y);
    }
    if (columns && rows) mixShades();
  };

  const cellAt = (event: PointerEvent) => {
    const box = canvas.getBoundingClientRect();
    return { x: (event.clientX - box.left) / CELL, y: (event.clientY - box.top) / CELL };
  };
  const onMove = (event: PointerEvent) => {
    if (event.pointerType !== "mouse") return;
    const { x, y } = cellAt(event);
    const at = performance.now();
    if (at - last.at < 140 || Math.hypot(x - last.x, y - last.y) < 3) return;
    last = { x, y, at };
    drop(x, y, 0.42);
  };
  const onDown = (event: PointerEvent) => {
    const { x, y } = cellAt(event);
    drop(x, y, 1.15);
  };

  const resized = new ResizeObserver(layout);
  resized.observe(canvas);
  const stopLook = onLookChange(mixShades);
  const inView = new IntersectionObserver(([entry]) => {
    visible = Boolean(entry?.isIntersecting);
    clearTimeout(timer);
    if (!visible || still.matches) return;
    timer = setTimeout(rain, 250);
    if (drops.length) frame ||= requestAnimationFrame(step);
  });
  inView.observe(canvas);
  still.addEventListener("change", repaint);
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerdown", onDown);

  return () => {
    clearTimeout(timer);
    cancelAnimationFrame(frame);
    resized.disconnect();
    inView.disconnect();
    stopLook();
    still.removeEventListener("change", repaint);
    canvas.removeEventListener("pointermove", onMove);
    canvas.removeEventListener("pointerdown", onDown);
  };
}

export function Ripple() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => (ref.current ? run(ref.current) : undefined), []);
  return (
    <canvas
      ref={ref}
      className="touch-pan-y w-[60%] h-full absolute right-0 inset-y-0 [-webkit-mask-image:radial-gradient(50%_50%,#000_34%,#0000_100%)] [mask-image:radial-gradient(50%_50%,#000_34%,#0000)] max-md:w-[calc(100%_+_40px)] max-md:h-72.5 max-md:-mx-5 max-md:mt-2 max-md:mb-0 max-md:order-1 max-md:static"
      aria-hidden="true"
    />
  );
}
