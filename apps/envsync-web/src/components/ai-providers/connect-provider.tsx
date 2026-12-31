import { useEffect, useState } from "react";

import { ServiceMark } from "@/components/brand/service-mark";
import { usePlaceOptions } from "@/components/brand/place-name";
import { Button } from "@/components/ui/button";
import { Choice } from "@/components/ui/check";
import { FormDialog } from "@/components/ui/dialog";
import { Field, TextField } from "@/components/ui/fields";
import { Pick } from "@/components/ui/pick";
import { useForm } from "@/components/ui/quick-form";
import { toast } from "@/components/ui/toast";
import { allowHost, type Provider, type ProvidersPage, saveProvider } from "@/data/ai-providers.functions";
import { hostOf, type Maker, MAKERS } from "@/lib/ai-providers";
import { useAct } from "@/lib/use-shell";

import { ANY_ROLE, EVERY_PROJECT, formOf, freeName, isPrivate, problemsOf, toInput } from "./provider-form";

type Props = {
  open: boolean;
  /** The provider to change, or null to connect a new one. */
  now: Provider | null;
  page: ProvidersPage;
  onClose: () => void;
  onMade: (id: string) => void;
};

export function ConnectProvider({ open, now, page, onClose, onMade }: Props) {
  const act = useAct();
  const places = usePlaceOptions();
  const [maker, setMaker] = useState<Maker | null>(null);
  const { form, set, tried, setTried } = useForm(open, () => formOf(now));
  /** An address the API found to be inside a private network, though its name doesn't show it. */
  const [closedHost, setClosedHost] = useState("");
  useEffect(() => {
    if (open) setMaker(MAKERS.find((one) => one.id === now?.maker) ?? null);
  }, [open, now?.maker]);

  const names = page.providers.map(({ name }) => name);
  const host = hostOf(form.address);
  const closed = !!host && (isPrivate(host) || host === closedHost) && !page.hosts.includes(host);
  const wrong = problemsOf(form, now, names, closed);
  const shown: Partial<typeof wrong> = tried ? wrong : {};
  // Most providers have one address, so it only shows where someone has to fill it in.
  const asksAddress = !!maker && (!maker.url || (!!now && maker.url !== now.address));

  const pick = (next: Maker | null) => {
    setMaker(next);
    setTried(false);
    if (next) set({ address: next.url, name: freeName(next, names) });
  };
  const submit = async () => {
    setTried(true);
    if (!maker || Object.values(wrong).some(Boolean)) return false;
    const input = toInput(form, maker.id, now);
    const saved = await act(() => saveProvider({ data: { id: now?.id ?? null, input } }));
    if (saved === false) return false;
    if (saved.blocked) {
      setClosedHost(host);
      return false;
    }
    if (saved.key === "invalid_key") toast.error(`${maker.name} refused this key`, { description: "Edit it to put in a new one." });
    else {
      toast.success(now ? `${input.name} saved` : `${input.name} is connected`, {
        description: saved.key === "ok" ? "EnvSync checked the key, and it works." : undefined,
      });
    }
    if (!now) onMade(saved.id);
  };

  const address = (
    <>
      <TextField
        label="Address"
        mono
        autoFocus={!now && asksAddress}
        value={form.address}
        onChange={(next) => set({ address: next })}
        placeholder={maker?.example || "https://llm.company.com/v1"}
        hint={maker?.note ?? (asksAddress && "Any address that works like OpenAI's.")}
        error={shown.address}
      />
      {closed && (
        <Choice
          as="switch"
          checked={false}
          onChange={() => act(() => allowHost({ data: host }), { done: `${host} is allowed` })}
          label={`Allow ${host}`}
          hint="Only turn this on for a server your company runs."
        />
      )}
    </>
  );

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      wide
      title={now ? `Edit ${now.name}` : maker ? `Connect ${maker.id === "openai-compatible" ? "your own" : maker.name}` : "Connect provider"}
      note={now ? undefined : maker ? "EnvSync locks the key away and never shows it again." : "Who runs the models you want to use?"}
      submit={now ? "Save" : maker ? "Connect" : undefined}
      secondary={
        !now &&
        maker && (
          <Button icon="Back" look="ghost" onClick={() => pick(null)}>
            All providers
          </Button>
        )
      }
      onSubmit={submit}
    >
      {maker ? (
        <>
          {asksAddress && address}
          <TextField
            label="Key"
            mono
            type="password"
            autoComplete="new-password"
            autoFocus={!asksAddress}
            value={form.key}
            onChange={(key) => set({ key })}
            hint={now && `Leave it empty to keep the one that ends in ${now.hint ?? "…"}.`}
            error={shown.key}
          />
          <TextField
            label="Models"
            value={form.models}
            onChange={(models) => set({ models })}
            placeholder="big-model, small-model"
            hint="Put a comma between names. Only these can be used."
            error={shown.models}
          />
          <TextField
            label="Stop after this much a day, in dollars"
            mono
            inputMode="decimal"
            value={form.limit}
            onChange={(limit) => set({ limit })}
            placeholder="12"
            hint="It starts over at midnight UTC."
            error={shown.limit}
          />
          <div className="pair">
            <TextField
              label="Price in, per million tokens"
              mono
              inputMode="decimal"
              value={form.into}
              onChange={(into) => set({ into })}
              placeholder="3"
              error={shown.into}
            />
            <TextField
              label="Price out, per million tokens"
              mono
              inputMode="decimal"
              value={form.out}
              onChange={(out) => set({ out })}
              placeholder="15"
              error={shown.out}
            />
          </div>
          <p className="dim">The prices are on your provider's price page. EnvSync counts your spending with them.</p>
          <details className="fold" open={!!now || !!shown.name || (!asksAddress && !!shown.address) || undefined}>
            <summary>Name and who can use it</summary>
            <div>
              <TextField label="Name" value={form.name} onChange={(name) => set({ name })} error={shown.name} />
              <div className="pair">
                <Field label="Project">
                  <Pick
                    label="Project"
                    value={form.project}
                    onPick={(project) => set({ project })}
                    options={[{ value: EVERY_PROJECT, label: "Every project" }, ...places.projects]}
                  />
                </Field>
                <Field label="Role" hint="Org Admins can always use it.">
                  <Pick
                    label="Role"
                    value={form.role}
                    onPick={(role) => set({ role })}
                    options={[
                      { value: ANY_ROLE, label: "Any role" },
                      ...page.roles.map(({ name }) => ({ value: name, label: name })),
                    ]}
                  />
                </Field>
              </div>
              <Choice
                as="switch"
                checked={form.stepUp}
                onChange={(stepUp) => set({ stepUp })}
                label="Ask for a code first"
                hint="People confirm it's them before they use it. API keys and service tokens can't, so their calls are refused."
              />
              {!asksAddress && address}
            </div>
          </details>
        </>
      ) : (
        <Makers onPick={pick} />
      )}
    </FormDialog>
  );
}

const GROUPS = [...new Set(MAKERS.map(({ group }) => group))];

const Makers = ({ onPick }: { onPick: (maker: Maker) => void }) => (
  <div className="maker-pick">
    {GROUPS.map((group) => (
      <div role="group" aria-label={group} key={group}>
        <small className="dim">{group}</small>
        <div className="services">
          {MAKERS.filter((one) => one.group === group).map((maker) => (
            <button type="button" key={maker.id} onClick={() => onPick(maker)}>
              <ServiceMark name={maker.name} brand={maker.id} />
              <span className="cut">{maker.name}</span>
            </button>
          ))}
        </div>
      </div>
    ))}
  </div>
);
