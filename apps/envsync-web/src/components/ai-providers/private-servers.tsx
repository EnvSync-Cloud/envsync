import { Button } from "@/components/ui/button";
import { FormDialog } from "@/components/ui/dialog";

type Props = { open: boolean; hosts: string[]; onRemove?: (host: string) => void; onClose: () => void };

export const PrivateServers = ({ open, hosts, onRemove, onClose }: Props) => (
  <FormDialog
    open={open}
    onClose={onClose}
    title="Allowed private servers"
    note="Model servers inside your own network that EnvSync may call. You allow one while you connect it."
  >
    {hosts.length ? (
      <div className="lines">
        {hosts.map((host) => (
          <div key={host}>
            <span className="grow">
              <code title={host}>{host}</code>
            </span>
            {onRemove && (
              <Button look="ghost" aria-label={`Remove ${host}`} onClick={() => onRemove(host)}>
                Remove
              </Button>
            )}
          </div>
        ))}
      </div>
    ) : (
      <p className="dim">None yet. Public providers work without this.</p>
    )}
  </FormDialog>
);
