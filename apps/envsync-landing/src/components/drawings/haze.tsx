import { useEffect, useRef } from "react";

import { onLookChange } from "@/lib/look";

interface Blob {
  /** Center and size as shares of the canvas. */
  x: number;
  y: number;
  w: number;
  h: number;
  turn: number;
  color: string;
  soft: number;
  grain: number;
}

const BLOB = (
  color: string,
  [x, y]: [number, number],
  [w, h]: [number, number],
  turn: number,
  soft: number,
  grain: number,
): Blob => ({ x, y, w, h, turn, color, soft, grain });

const SCENES = {
  sky: {
    base: "--haze-1",
    blobs: [
      BLOB("--haze-4", [0.02, 0.02], [0.62, 0.72], 0.35, 0.85, 0.1),
      BLOB("--haze-2", [0.96, -0.06], [0.46, 0.6], -0.5, 0.45, 0.5),
      BLOB("--haze-3", [0.52, 0.1], [0.3, 0.34], 0.2, 0.9, 0.2),
      BLOB("--haze-2", [-0.02, 0.86], [0.22, 0.5], 0.3, 0.35, 0.6),
      BLOB("--haze-4", [1.02, 0.82], [0.26, 0.42], -0.2, 0.7, 0.4),
    ],
  },
  stage: {
    base: "--color-haze-ground",
    blobs: [
      BLOB("--haze-low", [0.62, 1.1], [0.62, 0.66], -0.12, 0.8, 0.35),
      BLOB("--haze-mid", [1.04, 0.98], [0.34, 0.5], -0.4, 0.6, 0.5),
    ],
  },
  dusk: {
    base: "--color-ground",
    blobs: [
      BLOB("--haze-faint", [0.22, 1.3], [0.6, 0.95], 0.15, 0.95, 0.18),
      BLOB("--haze-faint", [0.86, 1.24], [0.5, 0.9], -0.25, 0.95, 0.18),
    ],
  },
};

/** A fixed seed, so the grain is the same every time instead of shimmering on repaint. */
function makeNoise() {
  const noise = new Float32Array(65536);
  let seed = 20261225;
  for (let i = 0; i < noise.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    noise[i] = (seed >>> 8) / 16777215;
  }
  return noise;
}

let noise: Float32Array | undefined;

function paint(canvas: HTMLCanvasElement, look: keyof typeof SCENES) {
  const width = Math.min(1500, canvas.clientWidth);
  const height = Math.min(900, canvas.clientHeight);
  const context = canvas.getContext("2d");
  if (!width || !height || !context) return;
  const grain = (noise ??= makeNoise());

  const styles = getComputedStyle(canvas);
  const rgb = (name: string) => {
    const hex = styles.getPropertyValue(name).trim();
    return [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  };
  const base = rgb(SCENES[look].base);
  const blobs = SCENES[look].blobs.map((blob) => ({
    ...blob,
    rgb: rgb(blob.color),
    cos: Math.cos(blob.turn),
    sin: Math.sin(blob.turn),
  }));

  canvas.width = width;
  canvas.height = height;
  const image = context.createImageData(width, height);
  const stretch = width / Math.max(width, height * 1.5);
  for (let y = 0, at = 0; y < height; y++) {
    for (let x = 0; x < width; x++, at += 4) {
      const speck = grain[(x * 7 + y * 8191 + ((x * y) >> 3)) & 65535];
      let [red, green, blue] = base;
      for (const blob of blobs) {
        const dx = (x / width - blob.x) * stretch;
        const dy = y / height - blob.y;
        const along = (dx * blob.cos + dy * blob.sin) / blob.w;
        const across = (dy * blob.cos - dx * blob.sin) / blob.h;
        const reach = 1 + blob.soft / 2 - Math.hypot(along, across) + (speck - 0.5) * blob.grain;
        let mix = reach / blob.soft;
        if (mix <= 0) continue;
        mix = mix >= 1 ? 1 : mix * mix * (3 - 2 * mix);
        red += (blob.rgb[0] - red) * mix;
        green += (blob.rgb[1] - green) * mix;
        blue += (blob.rgb[2] - blue) * mix;
      }
      const dust = (speck - 0.5) * 9;
      image.data[at] = red + dust;
      image.data[at + 1] = green + dust;
      image.data[at + 2] = blue + dust;
      image.data[at + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
}

/** A grainy green glow behind a panel. It paints once, when it is about to come into view. */
export function Haze({ look, className = "" }: { look: keyof typeof SCENES; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let near = false;
    let paintedWidth = 0;
    const repaint = () => {
      if (!near) return;
      paintedWidth = canvas.clientWidth;
      paint(canvas, look);
      canvas.dataset.ready = "";
    };
    const visible = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        visible.disconnect();
        near = true;
        repaint();
      },
      { rootMargin: "500px" },
    );
    visible.observe(canvas);
    // Small width changes only stretch the canvas. Repainting each one would stall a resize.
    const resized = new ResizeObserver(() => {
      if (paintedWidth && Math.abs(canvas.clientWidth - paintedWidth) > paintedWidth * 0.12)
        repaint();
    });
    resized.observe(canvas);
    const stopLook = onLookChange(repaint);
    return () => {
      visible.disconnect();
      resized.disconnect();
      stopLook();
    };
  }, [look]);

  return <canvas ref={ref} className={`haze ${className}`} aria-hidden="true" />;
}
