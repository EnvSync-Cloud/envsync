import { Autocomplete } from "@base-ui/react/autocomplete";
import { Dialog } from "@base-ui/react/dialog";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";

import { Keys } from "@/components/ui/button";
import { Icon, type IconName } from "@/components/ui/icon";
import { findKeys, findPeople, type FoundKey, type FoundPerson } from "@/data/finder.functions";
import { count } from "@/lib/format";
import { allItems, type Nav, projectPath } from "@/lib/nav";
import { finder } from "@/lib/signals";
import { useAccess, useProjectOrNull, useShell } from "@/lib/use-shell";
import { usePreferences } from "@/lib/use-preferences";

type Entry = {
  value: string;
  label: string;
  hint?: string;
  icon: IconName;
  mono?: boolean;
  go?: string;
  run: () => void;
};
type Group = { name: string; items: Entry[] };

const LIMIT: Record<string, number> = { Keys: 8 };

export function Finder({ nav }: { nav: Nav }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  finder.useSignal(() => {
    setQuery("");
    setOpen(true);
  });
  const groups = useGroups(nav, open, query);
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Backdrop className="backdrop" data-quick />
        <Dialog.Popup className="finder">
          <Dialog.Title className="sr-only">Search or jump to</Dialog.Title>
          <Autocomplete.Root
            open
            inline
            items={groups}
            filter={null}
            autoHighlight="always"
            value={query}
            onValueChange={(next, details) => {
              // Picking an entry would otherwise write its name into the box.
              if (details.reason !== "item-press") setQuery(next);
            }}
            itemToStringValue={(entry) => entry.label}
          >
            <div>
              <label className="finder-top">
                <Icon name="Search" />
                <Autocomplete.Input
                  aria-label="Search or jump to"
                  placeholder="A key, a page, a person, an action"
                />
              </label>
              <Autocomplete.Empty>
                {groups.length === 0 && (
                  <div className="finder-none">
                    Nothing matches “{query}”. Values are never searched, only names.
                  </div>
                )}
              </Autocomplete.Empty>
              <Autocomplete.List className="finder-list">
                {(group: Group) => (
                  <Autocomplete.Group key={group.name} items={group.items}>
                    <Autocomplete.GroupLabel data-slot="command-group-label">
                      {group.name}
                    </Autocomplete.GroupLabel>
                    <Autocomplete.Collection>
                      {(entry: Entry) => (
                        <Autocomplete.Item
                          key={entry.value}
                          value={entry}
                          onClick={() => {
                            setOpen(false);
                            entry.run();
                          }}
                        >
                          <Icon name={entry.icon} />
                          <span data-mono={entry.mono || undefined}>{entry.label}</span>
                          {entry.hint && <small>{entry.hint}</small>}
                          {entry.go && (
                            <span className="finder-keys">
                              <Keys keys="g" />
                              <Keys keys={entry.go} />
                            </span>
                          )}
                        </Autocomplete.Item>
                      )}
                    </Autocomplete.Collection>
                  </Autocomplete.Group>
                )}
              </Autocomplete.List>
            </div>
          </Autocomplete.Root>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Key names and people, asked for a moment after typing stops. */
function useFound(open: boolean, query: string) {
  const [keys, setKeys] = useState<FoundKey[]>([]);
  const [people, setPeople] = useState<FoundPerson[]>([]);
  const text = query.trim();
  useEffect(() => {
    if (!open || !text) {
      setKeys([]);
      return;
    }
    let current = true;
    const timer = setTimeout(() => {
      findKeys({ data: text }).then(
        (found) => current && setKeys(found),
        () => current && setKeys([]),
      );
    }, 200);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [open, text]);
  const wanted = open && text !== "";
  useEffect(() => {
    if (wanted) findPeople().then(setPeople, () => setPeople([]));
  }, [wanted]);
  return { keys, people };
}

function useGroups(nav: Nav, open: boolean, query: string): Group[] {
  const { projects, requests } = useShell();
  const can = useAccess();
  const project = useProjectOrNull();
  const navigate = useNavigate();
  const [, setPreferences] = usePreferences();
  const { keys, people } = useFound(open, query);
  return useMemo(() => {
    if (!open) return [];
    const go = (to: string, search?: object) => () => void navigate({ to, search: search as never });
    const actions: Entry[] = [];
    if (project && can.edit) {
      const add = { create: true };
      if (project.secrets) {
        actions.push({ value: "add-secret", label: "Add secret", hint: project.name, icon: "Secret", run: go(projectPath(project.id, "secrets"), add) });
      }
      actions.push({ value: "add-variable", label: "Add variable", hint: project.name, icon: "Variable", run: go(projectPath(project.id, "variables"), add) });
      if (can.requests) {
        actions.push({ value: "add-request", label: "Create request", hint: project.name, icon: "Request access", run: go(projectPath(project.id, "approvals"), add) });
      }
    }
    if (project) {
      const page = project.secrets ? "secrets" : "variables";
      actions.push({ value: "compare", label: "Compare environments", hint: project.name, icon: "Compare", run: go(projectPath(project.id, page), { view: "compare" }) });
    }
    if (can.projects) {
      actions.push({ value: "add-project", label: "Create project", icon: "Project", run: go("/projects", { create: true }) });
    }
    if (can.people) {
      actions.push({ value: "invite", label: "Invite someone", icon: "Mail", run: go("/settings/users", { create: true }) });
    }
    actions.push(
      { value: "dark", label: "Use dark mode", icon: "Moon", run: () => setPreferences({ theme: "dark" }) },
      { value: "light", label: "Use light mode", icon: "Sun", run: () => setPreferences({ theme: "light" }) },
    );
    const text = query.trim();
    const all: Group[] = [
      { name: "Actions", items: actions },
      {
        name: "Go to",
        items: allItems(nav).map((item) => ({
          value: `page-${item.to}`,
          label: item.name,
          icon: item.icon,
          go: item.go,
          run: go(item.to),
        })),
      },
      {
        name: "Projects",
        items: projects.map((one) => ({
          value: `project-${one.id}`,
          label: one.name,
          hint: one.description,
          icon: "Project",
          run: go(projectPath(one.id)),
        })),
      },
    ];
    if (text) {
      all.unshift({
        name: "Keys",
        items: keys.map((found) => ({
          value: `key-${found.projectId}-${found.kind}-${found.key}`,
          label: found.key,
          hint: `${found.project}, ${count(found.environments.length, "environment")}`,
          icon: found.kind === "secrets" ? "Secret" : "Variable",
          mono: true,
          run: go(projectPath(found.projectId, found.kind), {
            key: found.key,
            env: found.environments.at(-1),
          }),
        })),
      });
      if (can.requests) {
        all.push({
          name: "Change requests",
          items: requests.map((request) => ({
            value: `request-${request.id}`,
            label: request.title,
            hint: request.status,
            icon: "Request access",
            run: go("/requests", { request: request.id }),
          })),
        });
      }
      all.push({
        name: "People",
        items: people.map((person) => ({
          value: `person-${person.id}`,
          label: person.name,
          hint: person.email,
          icon: "Human sponsor",
          run: go("/settings/users"),
        })),
      });
    }
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    const matches = ({ label, hint = "" }: Entry) => {
      const line = `${label} ${hint}`.toLowerCase();
      return words.every((word) => line.includes(word));
    };
    return all
      .map(({ name, items }) => ({
        name,
        items: items.filter(matches).slice(0, LIMIT[name] ?? (text ? 6 : 20)),
      }))
      .filter((group) => group.items.length > 0);
  }, [open, query, nav, projects, requests, project, keys, people]);
}
