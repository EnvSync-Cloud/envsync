import { Button, IconButton } from "@/components/ui/button";
import { FormDialog } from "@/components/ui/dialog";
import { Field, TextField } from "@/components/ui/fields";
import { Pick, Segments } from "@/components/ui/pick";
import { useForm } from "@/components/ui/quick-form";
import { createToken } from "@/data/project-settings.functions";
import { useAct, useProject } from "@/lib/use-shell";

const ALL = "all";
const NAME = 255;
const DAYS = ["1", "7", "30", "60", "90", "180", "365"].map((value) => ({
  value,
  label: value === "1" ? "1 day" : value === "365" ? "1 year" : `${value} days`,
}));

type Scope = { env: string; path: string };

function nameProblem(text: string) {
  if (!text.trim()) return "Say what will use it.";
  return text.trim().length > NAME && `Names stop at ${NAME} characters.`;
}

type CreateTokenProps = { open: boolean; onClose: () => void; onCreated: (token: string) => void };

export function CreateToken({ open, onClose, onCreated }: CreateTokenProps) {
  const { id: projectId, environments } = useProject();
  const act = useAct();
  const { form, set, tried, setTried } = useForm(open, () => ({
    name: "",
    scopes: [{ env: environments[0]?.id ?? ALL, path: "/" }] as Scope[],
    days: "90",
    write: false,
  }));
  const { name, scopes, days, write } = form;
  const badPath = scopes.some((scope) => !scope.path.startsWith("/"));

  const save = async () => {
    setTried(true);
    if (nameProblem(name) || badPath) return false;
    const reach = scopes.map(({ env, path }) => ({ env: env === ALL ? null : env, path }));
    const token = await act(() =>
      createToken({ data: { projectId, name, scopes: reach, write, days: Number(days) } }),
    );
    if (token === false) return false;
    onCreated(token);
  };
  const change = (at: number, part: Partial<Scope>) =>
    set({ scopes: scopes.map((scope, index) => (index === at ? { ...scope, ...part } : scope)) });
  const add = () => {
    const free = environments.find((env) => !scopes.some((scope) => scope.env === env.id));
    set({ scopes: [...scopes, { env: free?.id ?? ALL, path: "/" }] });
  };

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title="Create service token"
      submit="Create token"
      onSubmit={save}
    >
      <TextField
        label="Name"
        autoFocus
        value={name}
        placeholder="GitHub Actions"
        onChange={(next) => set({ name: next })}
        error={tried && nameProblem(name)}
      />
      <Field label="Can reach" error={tried && badPath && "Paths start with /."}>
        <div className="scopes">
          {scopes.map(({ env, path }, index) => (
            <div key={index}>
              <Pick
                label="Environment"
                value={env}
                onPick={(next) => change(index, { env: next })}
                options={[
                  ...environments.map((one) => ({
                    value: one.id,
                    label: one.name,
                    color: one.color,
                    protected: one.isProtected,
                  })),
                  { value: ALL, label: "All environments" },
                ]}
              />
              <input
                className="input"
                data-mono
                aria-label="Path"
                aria-invalid={(tried && !path.startsWith("/")) || undefined}
                autoComplete="off"
                spellCheck={false}
                value={path}
                onChange={(event) => change(index, { path: event.target.value })}
              />
              {scopes.length > 1 && (
                <IconButton
                  icon="Close"
                  label="Remove"
                  onClick={() => set({ scopes: scopes.filter((_, at) => at !== index) })}
                />
              )}
            </div>
          ))}
          <Button look="ghost" icon="Plus" onClick={add}>
            Add another
          </Button>
        </div>
      </Field>
      <div className="pair">
        <Field label="Permission">
          <Segments
            label="Permission"
            value={write ? "write" : "read"}
            onPick={(next) => set({ write: next === "write" })}
            options={[
              { value: "read", label: "Read" },
              { value: "write", label: "Read and write" },
            ]}
          />
        </Field>
        <Field label="Expires after">
          <Pick label="Expires after" value={days} onPick={(next) => set({ days: next })} options={DAYS} />
        </Field>
      </div>
    </FormDialog>
  );
}
