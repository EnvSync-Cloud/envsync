import { useEffect, useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";

import type { AiGatewayPolicy, OrgAiGateway } from "@/api/byok-agent.api";
import { ConnectorLogo } from "@/components/ConnectorLogo";
import { cn } from "@/lib/utils";
import {
  allPlaneNodes,
  buildTrafficPlane,
  highlightedPlaneIds,
  planeReadout,
  togglePlaneSelection,
  type PlaneNode,
  type PlaneStatus,
  type RoutingLiveCounts,
  type TrafficPlaneGraph,
} from "@/pages/AiProviders/ai-providers-routing";

const WIDTH = 1000;
const NODE_W = 196;
const COL_X = { source: 130, route: 500, target: 870 };

function columnY(index: number, count: number, height: number) {
  const top = 64;
  const bottom = height - 36;
  if (count <= 1) return (top + bottom) / 2;
  return top + ((bottom - top) * index) / (count - 1);
}

function nodePoint(node: PlaneNode, graph: TrafficPlaneGraph, height: number): { x: number; y: number } {
  if (node.kind === "source") {
    return { x: COL_X.source, y: columnY(graph.sources.indexOf(node), graph.sources.length, height) };
  }
  if (node.kind === "route") {
    return { x: COL_X.route, y: columnY(graph.routes.indexOf(node), graph.routes.length, height) };
  }
  return { x: COL_X.target, y: columnY(graph.targets.indexOf(node), graph.targets.length, height) };
}

function bezier(from: { x: number; y: number }, to: { x: number; y: number }, fromRight: boolean) {
  const x1 = from.x + (fromRight ? NODE_W / 2 : -NODE_W / 2);
  const x2 = to.x - NODE_W / 2;
  const mx = (x1 + x2) / 2;
  return `M ${x1} ${from.y} C ${mx} ${from.y}, ${mx} ${to.y}, ${x2} ${to.y}`;
}

function statusDotClass(status: PlaneStatus) {
  if (status === "active") return "bg-accent-ink";
  if (status === "warning") return "bg-amber-400";
  return "bg-muted-foreground";
}

type TrafficRoutingPlaneProps = {
  gateways: OrgAiGateway[];
  live: RoutingLiveCounts;
  policies?: AiGatewayPolicy[];
  selectedNodeId?: string | null;
};

export function TrafficRoutingPlane({ gateways, live, policies = [], selectedNodeId }: TrafficRoutingPlaneProps) {
  const [open, setOpen] = useState(true);
  const [internalSelected, setInternalSelected] = useState<string | null>(null);
  const selected = selectedNodeId !== undefined ? selectedNodeId : internalSelected;

  const graph = useMemo(() => buildTrafficPlane({ gateways, live, policies }), [gateways, live, policies]);
  const height = Math.max(
    220,
    72 + Math.max(graph.sources.length, graph.routes.length, Math.max(graph.targets.length, 1)) * 64,
  );
  const highlight = highlightedPlaneIds(graph, selected);
  const positions = useMemo(() => {
    const map = new Map<string, { x: number; y: number }>();
    for (const node of allPlaneNodes(graph)) {
      map.set(node.id, nodePoint(node, graph, height));
    }
    return map;
  }, [graph, height]);

  useEffect(() => {
    if (selectedNodeId !== undefined) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setInternalSelected(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedNodeId]);

  useEffect(() => {
    if (selectedNodeId !== undefined) return;
    if (internalSelected && !allPlaneNodes(graph).some((node) => node.id === internalSelected)) {
      setInternalSelected(null);
    }
  }, [graph, internalSelected, selectedNodeId]);

  const readout = planeReadout(graph, selected, gateways, policies);

  return (
    <section
      data-testid="traffic-routing-plane"
      className="space-y-3 rounded-xl border border-border bg-card p-4"
    >
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-medium text-foreground">Traffic routing plane</h2>
          <p data-testid="traffic-routing-plane-caption" className="text-xs text-muted-foreground">
            Live visualization of connected providers. Selecting a node highlights traffic; it does not persist a route.
          </p>
        </div>
        <button
          type="button"
          data-testid="traffic-routing-plane-toggle"
          className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs text-foreground"
          aria-expanded={open}
          onClick={() => setOpen((current) => !current)}
        >
          {open ? "Hide" : "Show"}
          <ChevronDown className={cn("size-3.5 transition-transform", open ? "rotate-180" : "")} />
        </button>
      </div>

      {open ? (
        <div>
          <div className="overflow-x-auto rounded-lg border border-border bg-background">
          <div
            className="relative"
            style={{ width: WIDTH, height }}
            onClick={() => {
              if (selectedNodeId === undefined) setInternalSelected(null);
            }}
          >
            <svg
              className="absolute inset-0"
              width={WIDTH}
              height={height}
              viewBox={`0 0 ${WIDTH} ${height}`}
              role="img"
              aria-label="Traffic routing from sources through the model proxy to providers"
            >
              {graph.edges.map((edge) => {
                const from = positions.get(edge.from);
                const to = positions.get(edge.to);
                if (!from || !to) return null;
                const fromNode = allPlaneNodes(graph).find((node) => node.id === edge.from);
                const active = highlight.edges.has(edge.id);
                const dimmed = Boolean(selected) && !active;
                return (
                  <path
                    key={edge.id}
                    data-testid={`plane-edge-${edge.id}`}
                    data-active={active ? "true" : "false"}
                    data-dimmed={dimmed ? "true" : "false"}
                    d={bezier(from, to, fromNode?.kind !== "target")}
                    fill="none"
                    className={cn(
                      "stroke-[1.4] [stroke-dasharray:5_5] motion-safe:animate-[plane-dash_14s_linear_infinite]",
                      active && selected
                        ? "stroke-accent-ink"
                        : "stroke-muted-foreground",
                      dimmed ? "opacity-25" : "opacity-80",
                    )}
                  />
                );
              })}
            </svg>
            <style>{`@keyframes plane-dash { to { stroke-dashoffset: -40; } } @media (prefers-reduced-motion: reduce) { [data-testid="traffic-routing-plane"] path { animation: none !important; } }`}</style>
            {(["Sources", "Routing & policy", "Targets"] as const).map((label, index) => (
              <p
                key={label}
                className="pointer-events-none absolute top-2 text-[10px] uppercase tracking-wide text-muted-foreground"
                style={{ left: [COL_X.source, COL_X.route, COL_X.target][index], transform: "translateX(-50%)" }}
              >
                {label}
              </p>
            ))}
            {allPlaneNodes(graph).map((node) => {
              const point = positions.get(node.id);
              if (!point) return null;
              const dimmed = Boolean(selected) && !highlight.nodes.has(node.id);
              const pressed = selected === node.id;
              return (
                <button
                  key={node.id}
                  type="button"
                  data-testid={`plane-node-${node.id}`}
                  data-kind={node.kind}
                  data-status={node.status}
                  data-dimmed={dimmed ? "true" : "false"}
                  aria-pressed={pressed}
                  aria-label={`${node.label}${node.sublabel ? `, ${node.sublabel}` : ""}`}
                  className={cn(
                    "absolute flex w-[196px] items-center gap-2 rounded-full border bg-card px-2.5 py-1.5 text-left shadow-sm transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    pressed ? "border-foreground" : "border-border",
                    dimmed ? "opacity-30" : "opacity-100",
                  )}
                  style={{
                    left: point.x,
                    top: point.y,
                    transform: "translate(-50%, -50%)",
                  }}
                  onClick={(event) => {
                    event.stopPropagation();
                    if (selectedNodeId !== undefined) return;
                    setInternalSelected((current) => togglePlaneSelection(current, node.id));
                  }}
                >
                  <span className={cn("size-2 shrink-0 rounded-full", statusDotClass(node.status))} />
                  {node.kind !== "source" && (node.logoUrl || node.kind === "target") ? (
                    <ConnectorLogo name={node.label} logoUrl={node.logoUrl} size="sm" />
                  ) : null}
                  <span className="min-w-0">
                    <span className="block truncate text-xs text-foreground">{node.label}</span>
                    {node.sublabel ? (
                      <span className="block truncate text-[10px] text-muted-foreground">{node.sublabel}</span>
                    ) : null}
                  </span>
                </button>
              );
            })}
          </div>
          </div>
          <p
            data-testid="plane-readout"
            aria-live="polite"
            className="mt-2 text-xs text-muted-foreground"
          >
            {readout}
          </p>
        </div>
      ) : null}
    </section>
  );
}
