import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { Button } from "@shell/components/ui/button";
import { useAsk } from "@shell/components/ui/dialog";
import { Grid, type GridColumn } from "@shell/components/ui/grid";
import { Menu } from "@shell/components/ui/menu";
import { Page } from "@shell/components/ui/page";
import { Segments } from "@shell/components/ui/pick";
import { Empty, Note } from "@shell/components/ui/states";
import { toast } from "@shell/components/ui/toast";
import { loadPeople } from "@shell/data/projects.functions";
import { count } from "@shell/lib/format";
import { useHotkey } from "@shell/lib/hotkeys";
import { useAccess, useAct, useProject, useShell } from "@shell/lib/use-shell";

import { isAllowed, type RuleAction, useNoRule } from "../../../components/common/password-rules";
import { DatabaseDialog } from "../../../components/passwords/database-dialog";
import { type Database, isRunning, kinds, type Lease, longestOf } from "../../../components/passwords/databases";
import { LeaseList } from "../../../components/passwords/lease-list";
import { PasswordDialog } from "../../../components/passwords/password-dialog";
import {
  deleteDatabase,
  endPasswords,
  loadPasswords,
  switchDatabase,
} from "../../../data/temporary-passwords.functions";

export const Route = createFileRoute("/_app/projects/$projectId/temporary-passwords")({
  staticData: { title: "Temporary Passwords" },
  loader: async ({ params: { projectId } }) => {
    const [passwords, people] = await Promise.all([loadPasswords({ data: projectId }), loadPeople()]);
    return { ...passwords, people };
  },
  component: TemporaryPasswords,
});

function TemporaryPasswords() {
  const project = useProject();
  const { databases, rules, hosts, seen, leases, people } = Route.useLoaderData();
  const { me } = useShell();
  const can = useAccess();
  const act = useAct();
  const navigate = useNavigate();
  const noRule = useNoRule();
  const [ask, question] = useAsk();
  const [view, setView] = useState<"databases" | "leases">("databases");
  const [open, setOpen] = useState<"new" | Database | null>(null);
  const [taking, setTaking] = useState<Database | null>(null);
  const included = can.has("dynamic_secrets");
  const allowed = can.view && included && project.secrets;
  const canAdd = can.admin && allowed;
  useHotkey("c", () => canAdd && setOpen("new"));

  const may = (action: RuleAction, database: string) => isAllowed(rules, me.id, action, database);
  const running = leases.filter((lease) => isRunning(lease));
  const runningOf = ({ id }: Database) => running.filter(({ databaseId }) => databaseId === id).length;
  const hidden = databases.length - seen.length;

  const end = (ended: Lease[]) =>
    act(async () => {
      const { ended: done, problem } = await endPasswords({ data: ended.map(({ id }) => id) });
      if (!problem) toast(done > 1 ? `${done} passwords stopped` : "That password stopped working");
      else toast.error(`${count(ended.length - done, "password")} did not stop`, { description: problem });
    });

  const endOne = (lease: Lease) =>
    may("revoke", lease.databaseId)
      ? void end([lease])
      : ask(noRule("end this password", "It still stops by itself."));

  const endAll = () =>
    ask(
      running.some(({ databaseId }) => !may("revoke", databaseId))
        ? noRule("end all of these", "They still stop by themselves.")
        : {
            title: `End all ${running.length} passwords?`,
            body: "Anyone using one is cut off right away.",
            action: "End all",
            run: async () => void (await end(running)),
          },
    );

  const remove = (database: Database) => {
    if (runningOf(database)) {
      toast.error(`${database.name} still has passwords in use`, {
        description: "End them on Handed out first, or wait until they run out.",
      });
      return;
    }
    ask({
      title: `Delete ${database.name}?`,
      body: "Nobody can get a password for it any more, in any project. The database itself is not touched.",
      action: "Delete",
      run: async () =>
        (await act(() => deleteDatabase({ data: database.id }), { done: `${database.name} deleted` })) !== false,
    });
  };

  const turn = ({ id, name, on }: Database) =>
    act(() => switchDatabase({ data: { id, on: !on } }), { done: `${name} is ${on ? "off" : "on"}` });

  const columns: GridColumn<Database>[] = [
    {
      id: "name",
      label: "Database",
      width: "minmax(200px, 1.5fr)",
      phone: "title",
      cell: ({ name, kind, host, port, database }) => (
        <span className="two">
          <span title={name}>{name}</span>
          <small>
            {kinds[kind].name}, {host}:{port}/{database}
          </small>
        </span>
      ),
    },
    {
      id: "life",
      label: "Lasts",
      width: "100px",
      phone: "meta",
      cell: (database) => <span className="dim">{count(longestOf(database), "minute")}</span>,
    },
    {
      id: "live",
      label: "In use",
      width: "80px",
      cell: (database) => (
        <span className="dim num">{seen.includes(database.id) ? runningOf(database) : "Hidden"}</span>
      ),
    },
    {
      id: "take",
      label: "",
      width: "130px",
      align: "end",
      phone: "side",
      cell: (database) => (
        <Button
          disabled={!database.on}
          onClick={() => (may("issue", database.id) ? setTaking(database) : ask(noRule("get a password here")))}
        >
          {database.on ? "Get a password" : "Off"}
        </Button>
      ),
    },
  ];
  if (can.admin) {
    columns.push({
      id: "acts",
      label: "",
      width: "34px",
      align: "end",
      phone: "side",
      cell: (database) => (
        <Menu
          label={`More for ${database.name}`}
          acts={[
            { label: "Edit", icon: "Edit", run: () => setOpen(database) },
            {
              label: database.on ? "Turn off" : "Turn on",
              icon: database.on ? "Hide" : "Show",
              run: () => void turn(database),
            },
            { label: "Delete", icon: "Trash", danger: true, line: true, run: () => remove(database) },
          ]}
        />
      ),
    });
  }

  const add = (keys?: string) =>
    canAdd && (
      <Button look="main" icon="Plus" keys={keys} onClick={() => setOpen("new")}>
        Add database
      </Button>
    );

  return (
    <Page
      title="Temporary Passwords"
      count={databases.length}
      allowed={allowed}
      needs={included ? "You need access to this project's secrets." : "Your plan doesn't include temporary passwords."}
      note={databases.length > 0 && "Every project shares these databases."}
      actions={
        view === "databases"
          ? add("c")
          : can.admin &&
            running.length > 0 && (
              <Button look="danger" onClick={endAll}>
                End all
              </Button>
            )
      }
      tools={
        databases.length > 0 && (
          <Segments
            label="Show"
            value={view}
            onPick={setView}
            options={[
              { value: "databases", label: "Databases" },
              { value: "leases", label: "Handed out", count: running.length },
            ]}
          />
        )
      }
    >
      {view === "databases" || !databases.length ? (
        <Grid
          label="Databases"
          className="tokens"
          rows={databases}
          id={({ id }) => id}
          nameOf={({ name }) => name}
          columns={columns}
          empty={
            <Empty sketch="keys" title="No databases yet" action={add()}>
              Instead of one shared password, each person gets their own, for an hour at most. Then it stops working by
              itself.
            </Empty>
          }
        />
      ) : (
        <>
          {hidden > 0 && (
            <div className="strip">
              <Note
                icon="Policy"
                action={
                  can.admin && (
                    <Button onClick={() => navigate({ to: "/settings/password-rules" })}>Open Password Rules</Button>
                  )
                }
              >
                No rule lets you look up passwords for {count(hidden, "database")}, so theirs aren't listed here.
              </Note>
            </div>
          )}
          <LeaseList
            leases={leases}
            databases={databases}
            people={people}
            canEnd={({ who }) => can.admin || who === me.id}
            onEnd={endOne}
          />
        </>
      )}
      <DatabaseDialog
        open={open !== null}
        onClose={() => setOpen(null)}
        hosts={hosts}
        editing={open === "new" ? null : open}
      />
      <PasswordDialog project={project} database={taking} onClose={() => setTaking(null)} />
      {question}
    </Page>
  );
}
