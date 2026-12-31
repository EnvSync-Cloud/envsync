import { Badge } from "@/components/ui/marks";
import type { Provider } from "@/data/ai-providers.functions";

import { dollars, isFull, round } from "./words";

export function ProviderStatus({ provider }: { provider: Provider }) {
  if (provider.refused) return <Badge tone="bad">Key refused</Badge>;
  return isFull(provider) ? <Badge tone="warn">Limit reached</Badge> : <Badge tone="good">Working</Badge>;
}

export function Spent({ provider: { spent, limit } }: { provider: Provider }) {
  return (
    <span className="spent">
      <span className="num">
        {dollars(spent)}
        <span className="dim"> of {round(limit)}</span>
      </span>
      <i className="meter" data-high={spent > limit * 0.8 || undefined}>
        <i style={{ width: `${limit ? Math.min(100, (spent / limit) * 100) : 100}%` }} />
      </i>
    </span>
  );
}
