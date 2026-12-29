import { useRef, useState } from "react";

import { Grid } from "@/components/dashboard/grid";
import { DashIcon, EnvMark } from "@/components/dashboard/icons";
import { useDashboard } from "@/components/dashboard/dashboard-context";
import { Badge } from "@/components/dashboard/parts/badges";
import { Btn, IconBtn } from "@/components/dashboard/parts/buttons";
import { Switch } from "@/components/dashboard/parts/controls";
import { Line, Lines, Next, Section } from "@/components/dashboard/parts/layout";
import { CARD, CODE, CUT, INPUT, SMALL } from "@/components/dashboard/parts/styles";
import { ENVIRONMENTS, type Tone } from "@/content/dashboard";

const TOKENS: {
  name: string;
  reach: string;
  can: string;
  last: string;
  ends: string;
  soon?: boolean;
  status: string;
  tone: Tone;
}[] = [
  {
    name: "GitHub Actions",
    reach: "Staging, Production",
    can: "Read",
    last: "22 min ago",
    ends: "Feb 28, 2027",
    status: "Active",
    tone: "good",
  },
  {
    name: "Preview deploys",
    reach: "Development",
    can: "Read and write",
    last: "5 hr ago",
    ends: "in 9 days",
    soon: true,
    status: "Rotating",
    tone: "warn",
  },
  {
    name: "Old build server",
    reach: "All environments",
    can: "Read",
    last: "Nov 19",
    ends: "Expired",
    soon: true,
    status: "Expired",
    tone: "bad",
  },
];

const PARTS = ["General", "Values", "Service tokens", "Delete"];

export function Settings() {
  const { go, later, toast } = useDashboard();
  const [saved, setSaved] = useState({
    name: "storefront",
    text: "The shop, the cart and the checkout",
  });
  const [draft, setDraft] = useState(saved);
  const [secrets, setSecrets] = useState(true);
  const body = useRef<HTMLDivElement>(null);
  const changed = draft.name !== saved.name || draft.text !== saved.text;

  return (
    <div className="mx-auto grid w-full max-w-260 grid-cols-[150px_minmax(0,1fr)] items-start gap-10 px-5 pt-6 pb-20 @max-[1241px]/dash:grid-cols-[minmax(0,1fr)] @max-[1241px]/dash:gap-5 phone:px-4 phone:pt-4 phone:pb-16">
      <nav
        aria-label="On this page"
        className="sticky top-6 grid gap-0.5 @max-[1241px]/dash:hidden"
      >
        {PARTS.map((name, index) => (
          <button
            key={name}
            type="button"
            onClick={() => {
              // Only the window may scroll, so this sets its position instead of calling scrollIntoView.
              const part = body.current?.children[index];
              const frame = body.current?.closest("[data-dash-page]");
              if (!part || !frame) return;
              frame.scrollTo({
                top:
                  frame.scrollTop +
                  part.getBoundingClientRect().top -
                  frame.getBoundingClientRect().top -
                  20,
                behavior: "smooth",
              });
            }}
            className="h-(--control) cursor-pointer rounded-control px-2 text-left text-dash-soft hover:bg-dash-hover hover:text-dash-text"
          >
            {name}
          </button>
        ))}
      </nav>
      <div ref={body} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-10">
        <Section title="General" text="How the project shows up for everyone.">
          <form
            className={`${CARD} grid min-w-0 gap-4 p-4`}
            onSubmit={(event) => {
              event.preventDefault();
              setSaved(draft);
              toast({ title: "Project saved", done: true });
            }}
          >
            <label className="grid gap-1">
              <span className="font-medium">Name</span>
              <input
                type="text"
                value={draft.name}
                onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                autoComplete="off"
                spellCheck={false}
                className={INPUT}
              />
            </label>
            <label className="grid gap-1">
              <span className="font-medium">Description</span>
              <textarea
                rows={2}
                value={draft.text}
                onChange={(event) => setDraft({ ...draft, text: event.target.value })}
                className={`${INPUT} field-sizing-content max-h-65 min-h-15.5! resize-y py-2! leading-normal`}
              />
            </label>
            <div className="flex items-center gap-2">
              <span className="mr-auto inline-flex min-w-0 items-center gap-2 text-[12px] text-dash-soft">
                Project ID <code className={`${CODE} truncate`}>storefront</code>
                <IconBtn icon="copy" label="Copy the project ID" onClick={later} />
              </span>
              <Btn look="main" type="submit" disabled={!changed || !draft.name.trim()}>
                Save
              </Btn>
            </div>
          </form>
        </Section>

        <Section title="Values" text="What this project can hold, and where.">
          <Lines>
            <div className="flex items-start gap-2 px-4 py-2">
              <span className="min-w-0 flex-1">
                Secrets
                <span className={`${SMALL} block`}>
                  Encrypted values next to the plain variables. Turning this off hides them and
                  deletes nothing.
                </span>
              </span>
              <Switch label="Secrets" on={secrets} onChange={setSecrets} />
            </div>
            {ENVIRONMENTS.map(({ name }) => (
              <Line
                key={name}
                start={<EnvMark env={name} />}
                title={name}
                small={
                  name === "Production"
                    ? "Someone approves changes first"
                    : "Changes apply right away"
                }
                end={
                  <>
                    {name === "Development" && <Badge tone="plain">Default</Badge>}
                    <Next />
                  </>
                }
                onClick={() => go("storefront-environments")}
              />
            ))}
            <Line
              start={<DashIcon name="token" className="size-4 text-dash-soft" />}
              title="EnvSync holds the key"
              small="People with access can read secrets here and in the command line."
              wraps
              end={<Btn onClick={later}>Hold it yourself</Btn>}
            />
          </Lines>
        </Section>

        <Section
          title="Service tokens"
          text="Let a build server or an app read this project without a person signed in. Each one reaches only what you pick."
          action={
            <Btn icon="add" onClick={later}>
              Create token
            </Btn>
          }
        >
          <div className={`${CARD} relative overflow-x-auto`}>
            <Grid
              inset
              label="Service tokens"
              track="minmax(96px,1fr) minmax(96px,1fr) 104px 92px 92px 84px 34px"
              columns={[
                { name: "Name", phone: "title" },
                { name: "Can reach", phone: "meta" },
                { name: "Permission", phone: "hide" },
                { name: "Last used", phone: "hide" },
                { name: "Expires", phone: "hide" },
                { name: "Status", phone: "side" },
                { name: "Actions", phone: "side", end: true, unseen: true },
              ]}
              rows={TOKENS.map(({ name, reach, can, last, ends, soon, status, tone }) => ({
                id: name,
                cells: [
                  <span key="name" className={CUT}>
                    {name}
                  </span>,
                  <span key="reach" className={`${CUT} text-dash-soft`}>
                    {reach}
                  </span>,
                  can,
                  <span key="last" className="text-dash-soft tabular-nums">
                    {last}
                  </span>,
                  <span key="ends" className={soon ? "text-dash-warn" : "text-dash-soft"}>
                    {ends}
                  </span>,
                  <Badge key="status" tone={tone}>
                    {status}
                  </Badge>,
                  <IconBtn key="more" icon="more" label={`More for ${name}`} onClick={later} />,
                ],
              }))}
            />
          </div>
        </Section>

        <Section title="Delete project">
          <div className={`${CARD} grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 p-4`}>
            <p className="text-wrap text-dash-soft">
              This deletes 49 keys in 3 environments, with their history.
            </p>
            <Btn look="danger" onClick={later}>
              Delete project
            </Btn>
          </div>
        </Section>
      </div>
    </div>
  );
}
