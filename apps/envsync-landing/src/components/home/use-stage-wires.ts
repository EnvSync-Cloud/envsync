import { type RefObject, useLayoutEffect, useState } from "react";

import type { Route } from "@/lib/story";

export interface Wires {
  width: number;
  height: number;
  lines: Record<Route, string>;
  /** What the cargo travels along, which reaches inside the parts at both ends. */
  ways: Record<Route, string>;
}

const INSIDE = 24;

type Point = { x: number; y: number };
const swoop = (from: Point, to: Point) => {
  const middle = (from.x + to.x) / 2;
  return `C${middle} ${from.y} ${middle} ${to.y} ${to.x} ${to.y}`;
};

function measure(stage: HTMLElement, site: string): Wires | undefined {
  const origin = stage.getBoundingClientRect();
  const boxOf = (part: string) => {
    const box = stage.querySelector(`[data-part="${part}"]`)?.getBoundingClientRect();
    if (!box) return;
    const left = Math.round(box.left - origin.left);
    const top = Math.round(box.top - origin.top);
    return {
      left,
      top,
      right: left + Math.round(box.width),
      bottom: top + Math.round(box.height),
      x: left + Math.round(box.width / 2),
      y: top + Math.round(box.height / 2),
    };
  };
  const [agent, broker, vault, target] = [
    boxOf("agent"),
    boxOf("broker"),
    boxOf("vault"),
    boxOf(site),
  ];
  if (!agent || !broker || !vault || !target) return;

  // On a phone the sites sit under the broker instead of beside it.
  const beside = target.left > broker.right;
  const entry = target.top + 22;
  const out = { x: broker.right + 6, y: broker.y };
  const back = { x: agent.right - 6, y: broker.y };
  const turn = Math.min(broker.right + 12, target.right - 13);

  const toSite = beside
    ? swoop(out, { x: target.left, y: entry })
    : `H${turn - 12}Q${turn} ${out.y} ${turn} ${out.y + 12}V${target.top}`;
  const low = agent.bottom + 86;
  const gutter = target.left - 22;
  const around = beside
    ? `M${agent.x} ${low - 24}V${low - 12}Q${agent.x} ${low} ${agent.x + 12} ${low}H${gutter - 12}Q${gutter} ${low} ${gutter} ${low - 12}V${entry + 12}Q${gutter} ${entry} ${gutter + 12} ${entry}H${target.left}`
    : `M${agent.x} ${agent.bottom + 80}V${target.top}`;
  const inside = beside ? `H${target.left + INSIDE}` : `V${target.top + INSIDE}`;
  const start = `M${broker.x} ${broker.y}`;

  return {
    width: Math.round(origin.width),
    height: Math.round(origin.height),
    lines: {
      agent: `M${back.x} ${back.y}H${broker.left - 6}`,
      vault: `M${broker.x} ${broker.top - 6}V${vault.bottom}`,
      site: `M${out.x} ${out.y}${toSite}`,
      direct: around,
    },
    ways: {
      agent: `M${back.x} ${back.y}H${broker.x}`,
      vault: `${start}V${vault.bottom - INSIDE}`,
      site: `${start}H${out.x}${toSite}${inside}`,
      direct: `${around}${inside}`,
    },
  };
}

export function useStageWires(ref: RefObject<HTMLElement | null>, site: string) {
  const [wires, setWires] = useState<Wires>();
  useLayoutEffect(() => {
    const stage = ref.current;
    if (!stage) return;
    const update = () => {
      const next = measure(stage, site);
      // Text inside a part resizes it all the time. Same paths keep the same object, and nothing re-renders.
      setWires((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next));
    };
    update();
    const resized = new ResizeObserver(update);
    resized.observe(stage);
    for (const part of stage.querySelectorAll("[data-part]")) resized.observe(part);
    void document.fonts.ready.then(update);
    return () => resized.disconnect();
  }, [ref, site]);
  return wires;
}
