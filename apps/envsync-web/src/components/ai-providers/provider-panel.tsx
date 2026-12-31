import { ServiceMark } from "@/components/brand/service-mark";
import { Button } from "@/components/ui/button";
import { Menu } from "@/components/ui/menu";
import { Panel } from "@/components/ui/page";
import { Facts, Note } from "@/components/ui/states";
import type { Provider } from "@/data/ai-providers.functions";
import { makerName, worksInThreads } from "@/lib/ai-providers";

import { useAudience } from "./provider-list";
import { ProviderStatus, Spent } from "./provider-state";
import { isFull } from "./words";

type Props = {
  provider: Provider;
  canEdit: boolean;
  onClose: () => void;
  onEdit: () => void;
  onDefault: () => void;
  onDelete: () => void;
  onCode: () => void;
};

export function ProviderPanel({ provider, canEdit, onClose, onEdit, onDefault, onDelete, onCode }: Props) {
  const audience = useAudience();
  const { name, maker, models, address, stepUp, hint, refused, isDefault } = provider;
  return (
    <Panel
      open
      onClose={onClose}
      name={name}
      title={
        <>
          <ServiceMark name={makerName(maker)} brand={maker} />
          <span className="cut">{name}</span>
        </>
      }
      actions={
        canEdit && (
          <Menu
            label={`More for ${name}`}
            acts={[
              !isDefault && { label: "Make default", icon: "Check", run: onDefault },
              { label: "Delete", icon: "Trash", danger: true, line: !isDefault, run: onDelete },
            ]}
          />
        )
      }
      footer={
        canEdit && (
          <Button icon="Edit" onClick={onEdit}>
            Edit
          </Button>
        )
      }
    >
      {refused && (
        <div className="panel-part">
          <Note icon="Warn" tone="bad">
            {makerName(maker)} refused this key, so nothing goes through.
          </Note>
          {canEdit && <Button onClick={onEdit}>Put in a new key</Button>}
        </div>
      )}
      <div className="panel-part">
        <h3>Spent today</h3>
        <Spent provider={provider} />
        <p className="dim">
          {isFull(provider)
            ? "It has reached its limit. Calls start again at midnight UTC."
            : "Calls stop at the limit and start again at midnight UTC."}
        </p>
      </div>
      <div className="panel-part">
        <Facts
          facts={[
            ["Status", <ProviderStatus provider={provider} />],
            ["Models", models.join(", ")],
            ["Who can use it", audience(provider)],
            ["Works in", worksInThreads(address) ? "Threads and code" : "Code only"],
            ["Asks for a code", stepUp ? "Yes" : "No"],
            ["Key", <code>••••{hint}</code>],
            ["Address", <code className="wrap">{address}</code>],
          ]}
        />
      </div>
      {!refused && (
        <div className="panel-part">
          <Button icon="CLI" onClick={onCode}>
            Use it in code
          </Button>
        </div>
      )}
    </Panel>
  );
}
