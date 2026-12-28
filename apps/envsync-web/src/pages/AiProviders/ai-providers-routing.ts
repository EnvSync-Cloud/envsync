import type { AiGatewayPolicy, OrgAiGateway } from "@/api/byok-agent.api";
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

export type RoutingRole = { id: string; name: string };
export type RoutingAgent = { id: string; name: string };

export type RoutingLiveCounts = {
  roleCount: number | null;
  agentCount: number | null;
  threadCount: number | null;
  connectors: RoutingConnector[];
  roles?: RoutingRole[];
  agents?: RoutingAgent[];
};

export function emptyLiveCounts(): RoutingLiveCounts {
  return { roleCount: null, agentCount: null, threadCount: null, connectors: [], roles: [], agents: [] };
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

function policyMatchesSource(policy: AiGatewayPolicy, sourceId: string): boolean {
  if (policy.source_scope === "all") return true;
  if (sourceId === "source-users") return policy.source_scope === "roles";
  if (sourceId === "source-agents") return policy.source_scope === "agents";
  return false;
}

function policyRouteStatus(policy: AiGatewayPolicy, gateway?: OrgAiGateway): PlaneStatus {
  if (!policy.enabled) return "inactive";
  if (gateway) return gatewayPlaneStatus(gateway);
  return "warning";
}

function policySublabel(policy: AiGatewayPolicy): string {
  const parts: string[] = [];
  if (policy.group_budget_limit) parts.push(compactCapLabel(policy.group_budget_limit).replace(" cap", ""));
  if (policy.group_token_limit != null) parts.push(`${policy.group_token_limit} tok`);
  if (policy.pii_redaction_enabled) parts.push(policy.pii_redaction_mode === "block" ? "PII block" : "PII redact");
  if (parts.length === 0) parts.push("HTTPS Proxy");
  return parts.join(" · ");
}

export function buildTrafficPlane(input: {
  gateways: OrgAiGateway[];
  live?: RoutingLiveCounts;
  policies?: AiGatewayPolicy[];
}): TrafficPlaneGraph {
  const live = input.live ?? emptyLiveCounts();
  const policies = (input.policies ?? []).filter((policy) => input.gateways.some((row) => row.id === policy.gateway_id));
  const gatewayIds = input.gateways.map((gateway) => gateway.id);
  const connectorIds = live.connectors.map((connector) => connector.id);
  const sources: PlaneNode[] = [
    {
      id: "source-users",
      kind: "source",
      label: "Users / Org roles",
      sublabel: countLabel(live.roleCount),
      status: countStatus(live.roleCount),
      routeIds: policies.length > 0
        ? policies.filter((policy) => policyMatchesSource(policy, "source-users")).map((policy) => policy.gateway_id)
        : gatewayIds,
    },
    {
      id: "source-agents",
      kind: "source",
      label: "MCP Agents",
      sublabel: countLabel(live.agentCount),
      status: countStatus(live.agentCount),
      routeIds: policies.length > 0
        ? [
          ...policies.filter((policy) => policyMatchesSource(policy, "source-agents")).map((policy) => policy.gateway_id),
          ...connectorIds,
        ]
        : [...gatewayIds, ...connectorIds],
    },
    {
      id: "source-threads",
      kind: "source",
      label: "EnvSync Threads",
      sublabel: countLabel(live.threadCount),
      status: countStatus(live.threadCount),
      routeIds: policies.length > 0
        ? policies.filter((policy) => policy.source_scope === "all").map((policy) => policy.gateway_id)
        : gatewayIds,
    },
  ];

  const routes: PlaneNode[] = policies.length > 0
    ? policies.map((policy) => {
      const gateway = input.gateways.find((row) => row.id === policy.gateway_id);
      return {
        id: `route-${policy.id}`,
        kind: "route" as const,
        label: policy.name,
        sublabel: policySublabel(policy),
        status: policyRouteStatus(policy, gateway),
        logoUrl: gateway ? providerLogoUrl(gateway.provider) : null,
        routeIds: [policy.gateway_id],
      };
    })
    : input.gateways.length > 0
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
      if (policies.length > 0) {
        const policy = policies.find((row) => route.id === `route-${row.id}`);
        if (!policy) continue;
        const matches = source.id === "source-threads"
          ? policy.source_scope === "all"
          : policyMatchesSource(policy, source.id);
        if (!matches) continue;
      }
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
  policies: AiGatewayPolicy[] = [],
): string {
  if (!selectedId) {
    if (gateways.length === 0) {
      return "Connect a provider to route organization traffic through the model proxy.";
    }
    return "Select a source, route, or target to see how traffic flows.";
  }
  const selected = allPlaneNodes(graph).find((node) => node.id === selectedId);
  if (!selected) return "Select a source, route, or target to see how traffic flows.";
  const policy = policies.find((row) => selected.id === `route-${row.id}`);
  const gateway = gateways.find((row) => selected.routeIds.includes(row.id))
    ?? gateways.find((row) => row.id === policy?.gateway_id);
  if (selected.id.startsWith("target-connector-")) {
    return `MCP Agents → Agent Access → ${selected.label}`;
  }
  if (!gateway) {
    if (selected.kind === "source") {
      return `${selected.label} → Routing plane → Connect a provider`;
    }
    return "Connect a provider to finish this route.";
  }
  const model = (policy?.allowed_models[0] ?? gateway.allowed_models[0]) ?? "allowed models";
  const target = providerLabel(gateway.provider);
  const routeName = policy?.name ?? gateway.name;
  if (selected.kind === "source") {
    return `${selected.label} → ${routeName} (${compactCapLabel(gateway.daily_spend_cap)}) → ${target} · ${model}`;
  }
  if (selected.kind === "route") {
    return `Users / Agents / Threads → ${routeName} · HTTPS Proxy · ${compactCapLabel(gateway.daily_spend_cap)} → ${target}`;
  }
  return `Organization traffic → ${routeName} → ${target} · ${model}`;
}


