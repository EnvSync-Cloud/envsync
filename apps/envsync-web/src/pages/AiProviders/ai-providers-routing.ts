import type { OrgAiGateway } from "@/api/byok-agent.api";
import { providerLabel, providerLogoUrl } from "@/pages/AiProviders/ai-providers-catalog";

export type PlaneNodeKind = "source" | "route" | "target";
export type PlaneStatus = "active" | "warning" | "inactive";

export type PlaneNode = {
  id: string;
  kind: PlaneNodeKind;
  label: string;
  sublabel?: string;
  status: PlaneStatus;
  logoUrl?: string | null;
  routeIds: string[];
};

export type PlaneEdge = {
  id: string;
  from: string;
  to: string;
  routeIds: string[];
};

export type TrafficPlaneGraph = {
  sources: PlaneNode[];
  routes: PlaneNode[];
  targets: PlaneNode[];
  edges: PlaneEdge[];
};

export type RoutingConnector = {
  id: string;
  name: string;
  logoUrl: string | null;
};

export type RoutingLiveCounts = {
  roleCount: number | null;
  agentCount: number | null;
  threadCount: number | null;
  connectors: RoutingConnector[];
};

export function emptyLiveCounts(): RoutingLiveCounts {
  return { roleCount: null, agentCount: null, threadCount: null, connectors: [] };
}

export function compactCapLabel(cap: string | null): string {
  if (cap == null || cap.trim() === "") return "No cap";
  const value = Number(cap);
  if (!Number.isFinite(value)) return "Cap set";
  if (value > 0 && value < 0.01) return "<$0.01/d cap";
  const shown = Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/\.?0+$/, "");
  return `$${shown}/d cap`;
}

export function gatewayPlaneStatus(gateway: OrgAiGateway): PlaneStatus {
  if (!gateway.allowed_models.length) return "inactive";
  if (gateway.daily_spend_cap == null || gateway.daily_spend_cap.trim() === "") return "warning";
  return "active";
}

function countLabel(count: number | null): string {
  return count == null ? "unknown" : String(count);
}

function countStatus(count: number | null): PlaneStatus {
  return count == null ? "warning" : "active";
}

const EMPTY_ROUTE_ID = "route-empty";

export function buildTrafficPlane(input: {
  gateways: OrgAiGateway[];
  live?: RoutingLiveCounts;
}): TrafficPlaneGraph {
  const live = input.live ?? emptyLiveCounts();
  const connectorIds = live.connectors.map((connector) => connector.id);
  const gatewayIds = input.gateways.map((gateway) => gateway.id);
  const sources: PlaneNode[] = [
    {
      id: "source-users",
      kind: "source",
      label: "Users / Org roles",
      sublabel: countLabel(live.roleCount),
      status: countStatus(live.roleCount),
      routeIds: gatewayIds,
    },
    {
      id: "source-agents",
      kind: "source",
      label: "MCP Agents",
      sublabel: countLabel(live.agentCount),
      status: countStatus(live.agentCount),
      routeIds: [...gatewayIds, ...connectorIds],
    },
    {
      id: "source-threads",
      kind: "source",
      label: "EnvSync Threads",
      sublabel: countLabel(live.threadCount),
      status: countStatus(live.threadCount),
      routeIds: gatewayIds,
    },
  ];

  const routes: PlaneNode[] = input.gateways.length > 0
    ? input.gateways.map((gateway) => ({
      id: `route-${gateway.id}`,
      kind: "route" as const,
      label: gateway.name,
      sublabel: `${compactCapLabel(gateway.daily_spend_cap)} · HTTPS Proxy`,
      status: gatewayPlaneStatus(gateway),
      logoUrl: providerLogoUrl(gateway.provider),
      routeIds: [gateway.id],
    }))
    : [{
      id: EMPTY_ROUTE_ID,
      kind: "route",
      label: "No route yet",
      sublabel: "Connect a provider",
      status: "inactive",
      routeIds: [],
    }];

  const targets: PlaneNode[] = input.gateways.map((gateway) => ({
    id: `target-${gateway.id}`,
    kind: "target",
    label: providerLabel(gateway.provider),
    sublabel: gateway.allowed_models[0] ?? "No models",
    status: gatewayPlaneStatus(gateway),
    logoUrl: providerLogoUrl(gateway.provider),
    routeIds: [gateway.id],
  }));

  for (const connector of live.connectors) {
    targets.push({
      id: `target-connector-${connector.id}`,
      kind: "target",
      label: connector.name,
      sublabel: "MCP connector",
      status: "active",
      logoUrl: connector.logoUrl,
      routeIds: [connector.id],
    });
  }

  const edges: PlaneEdge[] = [];
  for (const source of sources) {
    for (const route of routes) {
      const routeIds = route.routeIds.length > 0
        ? route.routeIds
        : source.routeIds;
      edges.push({
        id: `edge-${source.id}-${route.id}`,
        from: source.id,
        to: route.id,
        routeIds,
      });
    }
  }
  for (const route of routes) {
    for (const target of targets) {
      if (target.id.startsWith("target-connector-")) continue;
      const shared = route.routeIds.filter((id) => target.routeIds.includes(id));
      if (route.id === EMPTY_ROUTE_ID || shared.length > 0) {
        edges.push({
          id: `edge-${route.id}-${target.id}`,
          from: route.id,
          to: target.id,
          routeIds: shared.length > 0 ? shared : route.routeIds,
        });
      }
    }
  }
  const agentSource = sources.find((node) => node.id === "source-agents");
  if (agentSource) {
    for (const target of targets) {
      if (!target.id.startsWith("target-connector-")) continue;
      edges.push({
        id: `edge-${agentSource.id}-${target.id}`,
        from: agentSource.id,
        to: target.id,
        routeIds: [target.routeIds[0] ?? target.id],
      });
    }
  }

  return { sources, routes, targets, edges };
}

export function allPlaneNodes(graph: TrafficPlaneGraph): PlaneNode[] {
  return [...graph.sources, ...graph.routes, ...graph.targets];
}

export function togglePlaneSelection(current: string | null, next: string): string | null {
  return current === next ? null : next;
}

/** Node and edge ids that belong to the selected route (or everything when none selected). */
export function highlightedPlaneIds(graph: TrafficPlaneGraph, selectedId: string | null): {
  nodes: Set<string>;
  edges: Set<string>;
} {
  if (!selectedId) {
    return {
      nodes: new Set(allPlaneNodes(graph).map((node) => node.id)),
      edges: new Set(graph.edges.map((edge) => edge.id)),
    };
  }
  const selected = allPlaneNodes(graph).find((node) => node.id === selectedId);
  if (!selected) {
    return { nodes: new Set([selectedId]), edges: new Set() };
  }
  const wanted = new Set(selected.routeIds);
  const nodes = new Set<string>([selected.id]);
  const edges = new Set<string>();
  for (const edge of graph.edges) {
    const shares = edge.routeIds.some((id) => wanted.has(id))
      || (wanted.size === 0 && (edge.from === selected.id || edge.to === selected.id));
    if (!shares) continue;
    edges.add(edge.id);
    nodes.add(edge.from);
    nodes.add(edge.to);
  }
  for (const node of allPlaneNodes(graph)) {
    if (node.routeIds.some((id) => wanted.has(id))) nodes.add(node.id);
  }
  return { nodes, edges };
}

export function planeReadout(
  graph: TrafficPlaneGraph,
  selectedId: string | null,
  gateways: OrgAiGateway[],
): string {
  if (!selectedId) {
    if (gateways.length === 0) {
      return "Connect a provider to route organization traffic through the model proxy.";
    }
    return "Select a source, route, or target to see how traffic flows.";
  }
  const selected = allPlaneNodes(graph).find((node) => node.id === selectedId);
  if (!selected) return "Select a source, route, or target to see how traffic flows.";
  const gateway = gateways.find((row) => selected.routeIds.includes(row.id));
  if (selected.id.startsWith("target-connector-")) {
    return `MCP Agents → Agent Access → ${selected.label}`;
  }
  if (!gateway) {
    if (selected.kind === "source") {
      return `${selected.label} → Routing plane → Connect a provider`;
    }
    return "Connect a provider to finish this route.";
  }
  const model = gateway.allowed_models[0] ?? "allowed models";
  const target = providerLabel(gateway.provider);
  if (selected.kind === "source") {
    return `${selected.label} → ${gateway.name} (${compactCapLabel(gateway.daily_spend_cap)}) → ${target} · ${model}`;
  }
  if (selected.kind === "route") {
    return `Users / Agents / Threads → ${gateway.name} · HTTPS Proxy · ${compactCapLabel(gateway.daily_spend_cap)} → ${target}`;
  }
  return `Organization traffic → ${gateway.name} → ${target} · ${model}`;
}


