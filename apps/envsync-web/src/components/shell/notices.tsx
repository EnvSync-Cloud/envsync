import { useNavigate } from "@tanstack/react-router";
import { createContext, type ReactNode, use, useEffect, useMemo, useState } from "react";

import { Button, IconButton } from "@/components/ui/button";
import { Sheet } from "@/components/ui/dialog";
import { Time } from "@/components/ui/marks";
import { Empty } from "@/components/ui/states";
import type { Shell } from "@/data/session.functions";
import { notifications } from "@/lib/signals";
import { useNarrow } from "@/lib/use-narrow";
import { useShell } from "@/lib/use-shell";

export type Notice = {
  id: string;
  tone: "info" | "good" | "bad" | "warn";
  text: string;
  at: string;
  to: string;
};

const WINDOW = 30 * 24 * 60 * 60 * 1000;

/** The API keeps no notifications, so they come from requests waiting and requests decided. */
export function noticesFrom({ me, requests, projects }: Shell): Notice[] {
  const since = Date.now() - WINDOW;
  return requests
    .flatMap((request): Notice[] => {
      const project = projects.find((one) => one.id === request.projectId)?.name ?? "a project";
      const base = { id: `${request.id}:${request.status}`, at: request.at };
      const to = `/requests?request=${request.id}`;
      if (new Date(request.at).getTime() < since) return [];
      if (request.status === "pending" && request.by !== me.id) {
        return [{ ...base, to, tone: "info", text: `“${request.title}” is waiting in ${project}` }];
      }
      if (request.status === "failed") {
        return [{ ...base, to, tone: "bad", text: `“${request.title}” could not be applied` }];
      }
      if (request.by !== me.id) return [];
      if (request.status === "approved") {
        return [{ ...base, to, tone: "good", text: `“${request.title}” was approved` }];
      }
      if (request.status === "rejected") {
        return [{ ...base, to, tone: "warn", text: `“${request.title}” was rejected` }];
      }
      return [];
    })
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 50);
}

const STORE = "envsync-notices-read";
type Value = {
  notices: Notice[];
  isRead: (id: string) => boolean;
  unread: number;
  markRead: (ids: string[]) => void;
};
const Context = createContext<Value>({ notices: [], isRead: () => true, unread: 0, markRead: () => {} });

export const useNotices = () => use(Context);

export function NoticesProvider({ children }: { children: ReactNode }) {
  const shell = useShell();
  const notices = useMemo(() => noticesFrom(shell), [shell]);
  // What was read is known only in the browser. Until then nothing counts as unread.
  const [read, setRead] = useState<string[] | null>(null);
  useEffect(() => {
    try {
      setRead(JSON.parse(localStorage.getItem(STORE) ?? "[]") as string[]);
    } catch {
      setRead([]);
    }
  }, []);
  const isRead = (id: string) => read === null || read.includes(id);
  const markRead = (ids: string[]) => {
    const known = new Set(notices.map((notice) => notice.id));
    const next = [...new Set([...(read ?? []), ...ids])].filter((id) => known.has(id));
    setRead(next);
    try {
      localStorage.setItem(STORE, JSON.stringify(next));
    } catch {
      // Blocked storage only means they count as unread again next time.
    }
  };
  const unread = notices.filter((notice) => !isRead(notice.id)).length;
  return <Context value={{ notices, isRead, unread, markRead }}>{children}</Context>;
}

export function NoticesSheet() {
  const { notices, isRead, unread, markRead } = useNotices();
  const [open, setOpen] = useState(false);
  const narrow = useNarrow();
  const navigate = useNavigate();
  notifications.useSignal(() => setOpen(true));
  const close = () => setOpen(false);
  return (
    <Sheet open={open} onClose={close} side={narrow ? "bottom" : "right"} label="Notifications">
      <header className="sheet-top">
        <h2>Notifications</h2>
        {unread > 0 && (
          <Button look="ghost" onClick={() => markRead(notices.map((notice) => notice.id))}>
            Mark all read
          </Button>
        )}
        <IconButton icon="Close" label="Close" onClick={close} />
      </header>
      <div className="sheet-body">
        {notices.length ? (
          <ul className="notices">
            {notices.map((notice) => (
              <li key={notice.id}>
                <button
                  type="button"
                  data-tone={notice.tone}
                  data-unread={!isRead(notice.id) || undefined}
                  onClick={() => {
                    markRead([notice.id]);
                    close();
                    void navigate({ href: notice.to });
                  }}
                >
                  <i aria-hidden="true" />
                  <span>
                    {notice.text}
                    <small>
                      <Time at={notice.at} />
                    </small>
                  </span>
                  {!isRead(notice.id) && <span className="sr-only">Unread</span>}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <Empty sketch="log" title="No notifications yet">
            Requests that need you, and what became of yours, show up here.
          </Empty>
        )}
      </div>
    </Sheet>
  );
}
