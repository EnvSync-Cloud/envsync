import { ServiceMark } from "@/components/brand/service-mark";
import { Grid, type GridColumn } from "@/components/ui/grid";
import type { Provider } from "@/data/ai-providers.functions";
import { makerName } from "@/lib/ai-providers";
import { useShell } from "@/lib/use-shell";

import { ProviderStatus, Spent } from "./provider-state";

export function useAudience() {
  const { projects } = useShell();
  return ({ project, role }: Provider) => {
    const place = project ? (projects.find(({ id }) => id === project)?.name ?? "A deleted project") : "Every project";
    return [place, role].filter(Boolean).join(", ");
  };
}

type Props = { providers: Provider[]; open: string | undefined; onOpen: (id: string) => void };

export function ProviderList({ providers, open, onOpen }: Props) {
  const audience = useAudience();
  const columns: GridColumn<Provider>[] = [
    {
      id: "name",
      label: "Provider",
      width: "minmax(190px, 1.5fr)",
      phone: "title",
      cell: ({ maker, name, isDefault, models }) => (
        <>
          <ServiceMark name={makerName(maker)} brand={maker} />
          <span className="two">
            <span title={name}>
              {name}
              {isDefault && providers.length > 1 && (
                <>
                  {" "}
                  <small className="tag">Default</small>
                </>
              )}
            </span>
            <small title={models.join(", ")}>{models.join(", ")}</small>
          </span>
        </>
      ),
    },
    {
      id: "who",
      label: "Who can use it",
      width: "minmax(130px, 0.9fr)",
      cell: (provider) => (
        <span className="cut dim" title={audience(provider)}>
          {audience(provider)}
        </span>
      ),
    },
    { id: "spent", label: "Spent today", width: "140px", phone: "meta", cell: (provider) => <Spent provider={provider} /> },
    {
      id: "state",
      label: "Status",
      width: "120px",
      align: "end",
      phone: "side",
      cell: (provider) => <ProviderStatus provider={provider} />,
    },
  ];
  return (
    <Grid
      label="Providers"
      className="tokens"
      rows={providers}
      id={({ id }) => id}
      nameOf={({ name }) => name}
      columns={columns}
      current={open}
      onOpen={({ id }) => onOpen(id)}
    />
  );
}
