import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { Button } from "@shell/components/ui/button";
import { useAsk } from "@shell/components/ui/dialog";
import { Grid, type GridColumn } from "@shell/components/ui/grid";
import { Badge, Person } from "@shell/components/ui/marks";
import { Menu } from "@shell/components/ui/menu";
import { Page } from "@shell/components/ui/page";
import { Empty, Note } from "@shell/components/ui/states";
import { loadPeople } from "@shell/data/projects.functions";
import { useAccess, useAct, useShell } from "@shell/lib/use-shell";

import type { Rule } from "../../components/common/password-rules";
import { kinds } from "../../components/passwords/databases";
import { RuleDialog } from "../../components/passwords/rule-dialog";
import { actionName, isOurs, placeOf, targetOf } from "../../components/passwords/rules";
import { deleteRule, loadPasswordRules } from "../../data/password-rules.functions";

const NOTE =
  "Who may get a database password, end one, or rotate a secret by hand. Nothing is allowed until a rule allows it. If two rules disagree, the answer is no.";

export const Route = createFileRoute("/_app/settings/password-rules")({
  staticData: { title: "Password Rules", note: NOTE },
  loader: async () => {
    const [loaded, people] = await Promise.all([loadPasswordRules(), loadPeople()]);
    return { ...loaded, people };
  },
  component: PasswordRules,
});

function PasswordRules() {
  const { rules, databases, rotations, people } = Route.useLoaderData();
  const { projects } = useShell();
  const can = useAccess();
  const act = useAct();
  const navigate = useNavigate();
  const [ask, question] = useAsk();
  const [open, setOpen] = useState<"new" | Rule | null>(null);
  const included = can.has("dynamic_secrets");

  const personOf = ({ who }: Rule) => people.find(({ id }) => id === who);
  const nameOf = (rule: Rule) => personOf(rule)?.name ?? "Someone who left";
  const target = (rule: Rule) => targetOf(rule, { databases, rotations, projects });
  const titleOf = (rule: Rule) => `${nameOf(rule)}, ${actionName(rule.action).toLowerCase()}`;

  const remove = (rule: Rule) =>
    ask({
      title: "Delete this rule?",
      body: rule.allow
        ? `${nameOf(rule)} can't do this any more, because nothing is allowed without a rule.`
        : "It is still refused, because nothing is allowed without a rule.",
      action: "Delete rule",
      run: async () => (await act(() => deleteRule({ data: rule.id }), { done: "Rule deleted" })) !== false,
    });

  const columns: GridColumn<Rule>[] = [
    {
      id: "who",
      label: "Who",
      width: "minmax(170px, 1.1fr)",
      phone: "title",
      cell: (rule) => <Person user={personOf(rule)} />,
    },
    {
      id: "may",
      label: "May",
      width: "minmax(140px, 0.9fr)",
      phone: "meta",
      cell: (rule) => {
        const { name, place } = target(rule);
        return (
          <span className="cut">
            {actionName(rule.action)}
            <span className="on-phone">
              , {name}
              {place && ` in ${place}`}
            </span>
          </span>
        );
      },
    },
    {
      id: "target",
      label: "Database or secret",
      width: "minmax(180px, 1.2fr)",
      cell: (rule) => {
        const { name, code, place } = target(rule);
        return (
          <span className="two">
            {code ? <code title={name}>{name}</code> : <span title={name}>{name}</span>}
            {place && <small>{place}</small>}
          </span>
        );
      },
    },
    {
      id: "allow",
      label: "Answer",
      width: "90px",
      phone: "side",
      cell: ({ allow }) => <Badge tone={allow ? "good" : "bad"}>{allow ? "Allowed" : "Refused"}</Badge>,
    },
    {
      id: "acts",
      label: "",
      width: "34px",
      align: "end",
      phone: "side",
      cell: (rule) => (
        <Menu
          label={`More for ${titleOf(rule)}`}
          acts={[
            isOurs(rule) && { label: "Edit", icon: "Edit", run: () => setOpen(rule) },
            { label: "Delete", icon: "Trash", danger: true, line: isOurs(rule), run: () => remove(rule) },
          ]}
        />
      ),
    },
  ];

  const add = (
    <Button look="main" icon="Plus" onClick={() => setOpen("new")}>
      Add rule
    </Button>
  );

  return (
    <Page
      title="Password Rules"
      count={rules.length}
      allowed={can.admin && included}
      needs={included ? "Password rules are for Org Admins." : "Your plan doesn't include temporary passwords."}
      note={NOTE}
      actions={add}
    >
      <div className="strip">
        <Note
          icon="Policy"
          action={<Button onClick={() => navigate({ to: "/agents" })}>Open Agent Access</Button>}
        >
          Access Groups decide which services an agent can reach. These rules are for people, and only about database
          passwords and rotation.
        </Note>
      </div>
      <Grid
        label="Password rules"
        className="tokens"
        rows={rules}
        id={({ id }) => id}
        nameOf={titleOf}
        columns={columns}
        onOpen={(rule) => isOurs(rule) && setOpen(rule)}
        empty={
          <Empty sketch="people" title="Nobody may use a database password yet" action={add}>
            {databases.length || rotations.length
              ? "Say who may do what with which database or secret."
              : "Add a database on a project's Temporary Passwords page first. Then say here who may use it."}
          </Empty>
        }
      />
      <RuleDialog
        open={open !== null}
        onClose={() => setOpen(null)}
        rules={rules}
        people={people}
        databases={databases.map(({ id, name, kind }) => ({ value: id, label: name, hint: kinds[kind].name }))}
        rotations={rotations.map((rotation) => ({
          value: rotation.id,
          label: `${rotation.key} in ${placeOf(rotation, projects)}`,
        }))}
        editing={open === "new" ? null : open}
      />
      {question}
    </Page>
  );
}
