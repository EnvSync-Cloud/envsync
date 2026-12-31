import { useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";

import { AgentButton } from "@/components/ui/agent-button";
import { Button } from "@/components/ui/button";
import { useAsk } from "@/components/ui/dialog";
import { Menu } from "@/components/ui/menu";
import { Page, Search } from "@/components/ui/page";
import { Pick, Segments } from "@/components/ui/pick";
import { Empty, Note } from "@/components/ui/states";
import type { KeySets } from "@/data/keys.functions";
import { openForExport } from "@/data/keys.functions";
import type { Colleague } from "@/data/projects.functions";
import type { Environment } from "@/data/session.functions";
import { copy, saveFile } from "@/lib/copy";
import { writeDotenv } from "@/lib/dotenv";
import { count } from "@/lib/format";
import { useHotkey } from "@/lib/hotkeys";
import { compareKeys, countKeys, type KeyKind, type KeyRow, type KeysSearch, one } from "@/lib/keys";
import { projectPath } from "@/lib/nav";
import { addKeysPrompt } from "@/lib/prompts";
import { useAccess, useAct, useProject } from "@/lib/use-shell";
import type { StoredKey } from "@/server/keys.server";

import { AddKey } from "./add-key";
import { ImportKeys } from "./import-keys";
import { KeyCompare } from "./key-compare";
import { KeyList } from "./key-list";
import { KeyPanel } from "./key-panel";
import { OwnKeyNote } from "./own-key";
import { type Draft, RequestChange } from "./request-change";
import { useKeyActions } from "./use-key-actions";

const FILTERS = {
  all: () => true,
  missing: (row: KeyRow) => row.missing.length > 0,
  different: (row: KeyRow) => row.distinct > 1,
  same: (row: KeyRow) => !row.missing.length && row.distinct === 1,
};
type Filter = keyof typeof FILTERS;
const NOTHING: Record<Filter, string> = {
  all: "",
  missing: "Nothing is missing",
  different: "Nothing differs",
  same: "Nothing is the same everywhere",
};

type KeysPageProps = { kind: KeyKind; sets: KeySets; people: Colleague[] };

export function KeysPage({ kind, sets, people }: KeysPageProps) {
  const project = useProject();
  const can = useAccess();
  const navigate = useNavigate();
  const title = kind === "secrets" ? "Secrets" : "Variables";
  const environments = project.environments.filter((env) => sets[env.id]);

  if (kind === "secrets" && !project.secrets) {
    return (
      <Page title={title}>
        <Empty icon="Secret" title="This project doesn't keep secrets">
          That was decided when it was created, and it can't be changed later.
        </Empty>
      </Page>
    );
  }
  if (!project.environments.length) {
    const manage = () => navigate({ to: projectPath(project.id, "environments") });
    return (
      <Page title={title} allowed={can.view}>
        <Empty
          icon="Environment"
          title="This project has no environments yet"
          action={can.projects && <Button onClick={manage}>Manage environments</Button>}
        >
          Keys belong to an environment, so add one first.
        </Empty>
      </Page>
    );
  }
  if (!environments.length) {
    const needs = `${title} need access to this project. Ask an Org Admin to add you under Access.`;
    return <Page title={title} allowed={false} needs={needs} />;
  }
  return <Keys kind={kind} sets={sets} people={people} environments={environments} />;
}

function Keys({ kind, sets, people, environments }: KeysPageProps & { environments: Environment[] }) {
  const project = useProject();
  const can = useAccess();
  const act = useAct();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as KeysSearch;
  const { save, reveal, copyValue } = useKeyActions();
  const locked = kind === "secrets" && !project.managed;

  const [text, setText] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [picked, setPicked] = useState<string[]>([]);
  const [editing, setEditing] = useState<{ id: string; before: string | null } | null>(null);
  const [adding, setAdding] = useState<{ start?: string } | null>(null);
  const [importing, setImporting] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [ask, question] = useAsk();

  const env =
    environments.find((one) => one.id === search.env) ?? environments.find((one) => one.isDefault) ?? environments[0]!;
  const comparing = search.view === "compare";
  const current = search.key ?? null;
  const go = (next: KeysSearch) => {
    const to = { ...search, create: undefined, import: undefined, ...next };
    void navigate({ to: ".", search: to as never, replace: true });
  };

  // A link can ask for a dialog. Leaving that in the address would open it again on the way back.
  useEffect(() => {
    if (!search.create && !search.import) return;
    if (can.edit && search.create) setAdding({});
    else if (can.edit) setImporting("");
    go({});
  }, [search.create, search.import]);
  useEffect(() => setPicked([]), [env.id, comparing]);

  const stored = sets[env.id]!;
  const find = (key: string | null) => stored.find((item) => item.key === key);
  const word = text.trim().toUpperCase();
  const listed = useMemo(
    () =>
      stored
        .filter(({ key }) => key.toUpperCase().includes(word))
        .sort((a, b) => a.key.localeCompare(b.key)),
    [stored, word],
  );
  const rows = useMemo(
    () => compareKeys(environments.map((one) => ({ env: one, keys: sets[one.id]! }))),
    [sets, project.environments],
  );
  const compared = rows.filter((row) => row.key.includes(word) && FILTERS[filter](row));
  const option = (value: Filter, label: string) => ({ value, label, count: rows.filter(FILTERS[value]).length });

  const open = (key: string, at = env) => go({ key, env: at.id });
  const edit = async ({ key }: StoredKey) => {
    open(key);
    const id = `${env.id}/${key}`;
    if (kind === "variables") return setEditing({ id, before: find(key)?.value ?? "" });
    if (locked) return setEditing({ id, before: null });
    const before = await act(() => reveal(env, key), { failed: `${key} couldn't be opened` });
    if (before !== false) setEditing({ id, before });
  };
  const saveValue = async (value: string) => {
    const key = current!;
    const edits = [{ key, value, operation: "UPDATE" as const }];
    if (env.isProtected) return setDraft({ env, edits, title: `Change ${key}` });
    if (await save(env, kind, edits, `${key} saved in ${env.name}`)) setEditing(null);
  };

  const removal = (keys: string[]) => keys.map((key) => ({ key, operation: "DELETE" as const }));
  const removeNow = async (keys: string[], done: string) => {
    if (!(await save(env, kind, removal(keys), done))) return false;
    setPicked([]);
    if (current && keys.includes(current)) go({ key: undefined });
    return true;
  };
  const askToRemove = (keys: string[]) => {
    const what = keys.length === 1 ? keys[0]! : countKeys(keys.length, kind);
    ask({
      title: `Delete ${what}?`,
      action: `Delete ${keys.length}`,
      run: () => removeNow(keys, `${what} deleted from ${env.name}`),
      body: (
        <>
          <p>
            {keys.length === 1 ? "It is" : "They are"} removed from <b>{env.name}</b> only.{" "}
            {can.recovery
              ? `You can undo this, or put ${keys.length === 1 ? "it" : "them"} back later from Recovery.`
              : "This cannot be undone."}
          </p>
          <p>
            {keys.slice(0, 6).join(", ")}
            {keys.length > 6 && ` and ${keys.length - 6} more`}
          </p>
        </>
      ),
    });
  };
  const remove = (key: string) => {
    if (env.isProtected) setDraft({ env, edits: removal([key]), title: `Delete ${key}` });
    // With no history to undo it from, the question comes first.
    else if (!can.recovery) askToRemove([key]);
    else void removeNow([key], `${key} deleted from ${env.name}`);
  };
  const removePicked = () => {
    if (!env.isProtected) return askToRemove(picked);
    setDraft({ env, edits: removal(picked), title: `Delete ${countKeys(picked.length, kind)}` });
  };

  const asLines = (items: StoredKey[]) =>
    kind === "secrets" ? items.map(({ key }) => `${key}=********`).join("\n") : writeDotenv(
      items.map(({ key, value = "" }) => ({ key, value })),
    );
  const exportFile = () =>
    ask({
      title: `Export ${countKeys(stored.length, kind)} from ${env.name}?`,
      action: "Download file",
      calm: true,
      body: "The file holds the real values as plain text, so anyone who gets it can read them. Keep it out of git, and delete it when you're done.",
      run: async () => {
        const keys = stored.map(({ key }) => key);
        const values = await act(() => openForExport({ data: { projectId: project.id, envId: env.id, keys } }), {
          done: `${countKeys(keys.length, kind)} exported`,
          failed: "Nothing was exported",
        });
        if (!values) return false;
        const name = `${project.name}-${env.name}`.toLowerCase().replace(/[^a-z0-9_-]+/g, "-");
        saveFile(`${name}.env`, `${writeDotenv(values)}\n`);
      },
    });

  const shown = find(current);
  useHotkey("c", () => can.edit && setAdding({}));
  useHotkey("e", () => shown && can.edit && void edit(shown));
  useHotkey("y", () => shown && !locked && copyValue(env, kind, shown));
  const jump = (index: number) => {
    const next = environments[index];
    if (next) go({ env: next.id });
  };
  useHotkey("1", () => jump(0));
  useHotkey("2", () => jump(1));
  useHotkey("3", () => jump(2));
  useHotkey("4", () => jump(3));

  const addButton = can.edit && (
    <Button look="main" icon="Plus" onClick={() => setAdding({})}>
      Add {one(kind)}
    </Button>
  );
  const listEmpty = text ? (
    <Empty
      icon="Search"
      title={`Nothing in ${env.name} matches “${text}”`}
      action={<Button onClick={() => setText("")}>Clear the search</Button>}
    />
  ) : (
    <Empty
      sketch="keys"
      title={`No ${kind} in ${env.name}`}
      action={
        can.edit && (
          <>
            {addButton}
            <AgentButton prompt={addKeysPrompt({ kind, project: project.name, env })}>
              {`Import ${kind === "secrets" ? "secrets" : "env"} with your agent`}
            </AgentButton>
          </>
        )
      }
    >
      {kind === "secrets"
        ? "Secrets are encrypted before they are stored. Add the first one, or have your agent list the ones you need."
        : "Settings that aren't secret live here, like a log level or a public address."}
    </Empty>
  );
  const showAll = () => {
    setText("");
    setFilter("all");
  };
  const compareEmpty = rows.length ? (
    <Empty
      icon="Compare"
      title={text ? `Nothing matches “${text}”` : NOTHING[filter]}
      action={<Button onClick={showAll}>Show everything</Button>}
    />
  ) : (
    <Empty sketch="keys" title={`No ${kind} yet`} action={addButton}>
      Add one and it shows up here, environment by environment.
    </Empty>
  );

  return (
    <Page
      title={kind === "secrets" ? "Secrets" : "Variables"}
      count={comparing ? rows.length : stored.length}
      actions={
        <>
          <Menu
            label="More"
            acts={[
              can.edit && { label: "Import", icon: "Import", run: () => setImporting("") },
              {
                label: "Export",
                icon: "Export",
                disabled: !stored.length || locked,
                run: () => {
                  if (kind === "secrets") return exportFile();
                  void copy(asLines(stored), `${count(stored.length, "line")} of .env`);
                },
              },
              can.recovery && {
                label: "Recovery",
                icon: "Rollback",
                line: true,
                run: () =>
                  void navigate({
                    to: projectPath(project.id, "recovery"),
                    search: { env: env.id, kind } as never,
                  }),
              },
              {
                label: "Manage environments",
                icon: "Environment",
                run: () => void navigate({ to: projectPath(project.id, "environments") }),
              },
            ]}
          />
          {can.edit && (
            <Button look="main" icon="Plus" keys="c" onClick={() => setAdding({})}>
              Add {one(kind)}
            </Button>
          )}
        </>
      }
      tools={
        <>
          {rows.length > 0 && (
            <Segments
              label="View"
              value={comparing ? "compare" : "list"}
              onPick={(view) => go({ view: view === "compare" ? view : undefined })}
              options={[
                { value: "list", label: "One environment", icon: "List" },
                { value: "compare", label: "Compare", icon: "Compare" },
              ]}
            />
          )}
          {comparing ? (
            <Segments
              label="Show"
              value={filter}
              onPick={setFilter}
              options={[
                { value: "all", label: "All" },
                option("missing", "Missing"),
                // Whether two secrets are equal can't be known without opening them.
                ...(kind === "variables" ? [option("different", "Different"), option("same", "Same")] : []),
              ]}
            />
          ) : (
            <Pick
              label="Environment"
              value={env.id}
              onPick={(next) => go({ env: next })}
              options={environments.map((one) => ({
                value: one.id,
                label: one.name,
                color: one.color,
                protected: one.isProtected,
                hint: one.isProtected ? "Protected" : one.isDefault ? "Default" : undefined,
              }))}
            />
          )}
          {rows.length > 0 && <Search value={text} onChange={setText} label={`Search ${kind}`} />}
        </>
      }
      side={
        <KeyPanel
          name={current}
          kind={kind}
          env={env}
          item={shown}
          row={rows.find((row) => row.key === current)}
          people={people}
          editing={editing?.id === `${env.id}/${current}` ? editing : null}
          onEdit={() => shown && void edit(shown)}
          onSave={saveValue}
          onCancel={() => setEditing(null)}
          onDelete={() => current && remove(current)}
          onAdd={() => setAdding({ start: current ?? undefined })}
          onEnv={(next) => go({ env: next.id })}
          onClose={() => {
            setEditing(null);
            go({ key: undefined });
          }}
        />
      }
    >
      {locked && (
        <div className="strip">
          <OwnKeyNote />
        </div>
      )}
      {!comparing && env.isProtected && can.edit && (
        <div className="strip">
          <Note icon="Policy">{env.name} is protected. Changes here go to someone for approval first.</Note>
        </div>
      )}
      {comparing ? (
        <KeyCompare
          kind={kind}
          environments={environments}
          rows={compared}
          current={current}
          env={env}
          onOpen={open}
          empty={compareEmpty}
        />
      ) : (
        <KeyList
          kind={kind}
          env={env}
          rows={listed}
          picked={picked}
          onPicked={setPicked}
          current={current}
          onOpen={open}
          onEdit={(item) => void edit(item)}
          onDelete={remove}
          empty={listEmpty}
        />
      )}
      {picked.length > 0 && (
        <div className="picked" role="toolbar" aria-label="Selected">
          <span>{picked.length} selected</span>
          <Button
            icon="Copy"
            onClick={() =>
              void copy(asLines(stored.filter(({ key }) => picked.includes(key))), count(picked.length, "line"))
            }
          >
            Copy as .env
          </Button>
          {can.edit && (
            <Button icon="Trash" look="danger" onClick={removePicked}>
              {env.isProtected ? "Request delete" : "Delete"}
            </Button>
          )}
          <Button look="ghost" onClick={() => setPicked([])}>
            Clear
          </Button>
        </div>
      )}
      <AddKey
        open={!!adding}
        onClose={() => setAdding(null)}
        kind={kind}
        environments={environments}
        sets={sets}
        env={env}
        start={adding?.start}
        onImport={setImporting}
        onAdded={(key, at) => {
          showAll();
          open(key, at);
        }}
      />
      <ImportKeys
        open={importing !== null}
        onClose={() => setImporting(null)}
        kind={kind}
        environments={environments}
        sets={sets}
        env={env}
        start={importing ?? ""}
      />
      <RequestChange
        draft={draft}
        kind={kind}
        onClose={() => setDraft(null)}
        onDone={() => {
          setPicked([]);
          setEditing(null);
        }}
      />
      {question}
    </Page>
  );
}
