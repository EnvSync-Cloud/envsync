import { useState } from "react";

import { IconButton } from "@/components/ui/button";
import { FormDialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/fields";
import { Pick, Segments } from "@/components/ui/pick";
import type { Provider } from "@/data/ai-providers.functions";
import { worksInThreads } from "@/lib/ai-providers";
import { quoted } from "@/lib/broker-command";
import { copy } from "@/lib/copy";
import { useLast } from "@/lib/use-last";
import { useConfig } from "@/lib/use-shell";

/** Where `envsync model up` listens. */
const LOCAL = "https://localhost:14447";

type Props = { provider: Provider | null; providers: Provider[]; onPick: (id: string) => void; onClose: () => void };

export function UseInCode({ provider, providers, onPick, onClose }: Props) {
  const [where, setWhere] = useState<"here" | "server">("here");
  const { apiUrl } = useConfig();
  const shown = useLast(provider);
  if (!shown) return null;
  const claude = !worksInThreads(shown.address);
  const body = JSON.stringify({
    model: shown.models[0],
    ...(claude && { max_tokens: 200 }),
    messages: [{ role: "user", content: "Hello" }],
  });
  const call = [
    `curl ${apiUrl}/api/ai/${claude ? "anthropic/v1/messages" : "v1/chat/completions"}`,
    `-H "Authorization: Bearer $ENVSYNC_TOKEN"`,
    `-H ${quoted(`x-envsync-gateway: ${shown.name}`)}`,
    `-H "Content-Type: application/json"`,
    `-d ${quoted(body)}`,
  ].join(" \\\n  ");

  return (
    <FormDialog
      open={provider !== null}
      onClose={onClose}
      wide
      title="Use in code"
      note="Your code talks to EnvSync, and EnvSync adds the key."
    >
      <Segments
        label="Where it runs"
        value={where}
        onPick={setWhere}
        options={[
          { value: "here", label: "On my computer" },
          { value: "server", label: "On a server" },
        ]}
      />
      {providers.length > 1 && (
        <Field label="Provider">
          <Pick
            label="Provider"
            value={shown.id}
            onPick={onPick}
            options={providers.map(({ id, name, models }) => ({ value: id, label: name, hint: models.join(", ") }))}
          />
        </Field>
      )}
      {where === "here" ? (
        <>
          <Snippet
            label="1. Start it and leave it running"
            hint="It signs in as you, so there is no key to copy."
            text={`envsync model up --provider ${quoted(shown.name)}`}
          />
          <Snippet
            label="2. Point your tool at it, in another window"
            hint={
              claude
                ? "Works with Claude Code and anything else made for Anthropic's API."
                : "Works with anything made for OpenAI's API."
            }
            text={claude ? `export ANTHROPIC_BASE_URL=${LOCAL}/anthropic` : `export OPENAI_BASE_URL=${LOCAL}/v1`}
          />
        </>
      ) : (
        <>
          <Snippet label="Call it like this" text={call} />
          <p className="dim">
            {claude ? (
              <>
                Sign in with an EnvSync API key as <code>ENVSYNC_TOKEN</code>. A service token doesn't work for this one.
              </>
            ) : (
              <>
                Sign in with an EnvSync API key or a service token as <code>ENVSYNC_TOKEN</code>. Send <code>stream</code>{" "}
                as true to get the answer as it is written.
              </>
            )}
          </p>
        </>
      )}
    </FormDialog>
  );
}

const Snippet = ({ label, hint, text }: { label: string; hint?: string; text: string }) => (
  <Field label={label} hint={hint}>
    <span className="value-box">
      <pre className="snippet" tabIndex={0} role="group" aria-label={label}>
        {text}
      </pre>
      <IconButton icon="Copy" label={`Copy: ${label}`} onClick={() => copy(text, "Command")} />
    </span>
  </Field>
);
