import { useState } from "react";

import { Icon } from "@/components/ui/icon";
import { Avatar } from "@/components/ui/marks";
import { Facts } from "@/components/ui/states";
import type { Entry } from "@/data/activity.functions";
import type { Colleague } from "@/data/projects.functions";
import { DAY, formatClock, formatMoment, useHydrated } from "@/lib/format";

import type { EntryWords } from "./activity-actions";
import { CATEGORY_ICONS, categoryOf } from "./describe";

function dayName(at: string | number, local: boolean) {
  return new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    month: "long",
    day: "numeric",
    timeZone: local ? undefined : "UTC",
  }).format(new Date(at));
}

function byDay(entries: Entry[], local: boolean) {
  const today = dayName(Date.now(), local);
  const yesterday = dayName(Date.now() - DAY, local);
  const recent = Date.now() - 3 * DAY;
  const days: { name: string; entries: Entry[] }[] = [];
  for (const entry of entries) {
    let name = dayName(entry.at, local);
    // The name has no year, so last year's day must not pass for today.
    if (Date.parse(entry.at) > recent) {
      if (name === today) name = "Today";
      else if (name === yesterday) name = "Yesterday";
    }
    const day = days.at(-1);
    if (day?.name === name) day.entries.push(entry);
    else days.push({ name, entries: [entry] });
  }
  return days;
}

type ActivityListProps = { entries: Entry[]; people: Colleague[]; words: (entry: Entry) => EntryWords };

export function ActivityList({ entries, people, words }: ActivityListProps) {
  const local = useHydrated();
  const [open, setOpen] = useState<string | null>(null);
  return byDay(entries, local).map((day) => (
    <section key={day.name}>
      <h2 suppressHydrationWarning>{day.name}</h2>
      <ol>
        {day.entries.map((entry) => (
          <Line
            key={entry.id}
            entry={entry}
            words={words(entry)}
            picture={people.find((one) => one.id === entry.by)?.picture}
            open={open === entry.id}
            onToggle={() => setOpen(open === entry.id ? null : entry.id)}
          />
        ))}
      </ol>
    </section>
  ));
}

type LineProps = {
  entry: Entry;
  words: EntryWords;
  picture?: string | null;
  open: boolean;
  onToggle: () => void;
};

function Line({ entry, words, picture, open, onToggle }: LineProps) {
  const local = useHydrated();
  const category = categoryOf(entry.action);
  const { person, action, on, details } = words;
  return (
    <li>
      <button type="button" aria-expanded={open} onClick={onToggle}>
        <time dateTime={entry.at}>{formatClock(entry.at, local)}</time>
        <span className="log-icon" data-of={category}>
          <Icon name={CATEGORY_ICONS[category]} />
        </span>
        <span className="log-text">
          <b>{person}</b> <span>{action}</span> <span className="dim">{details}</span>
        </span>
        <Icon name="Down" />
      </button>
      {open && (
        <div className="log-more">
          <Facts
            facts={[
              [
                "Person",
                <>
                  <Avatar name={person} picture={picture} size="small" />
                  {person}
                </>,
              ],
              ["When", formatMoment(entry.at)],
              ["Action", action],
              ...(on ? [["On", on] as [string, string]] : []),
              ...(details ? [["Details", details] as [string, string]] : []),
              ["Event ID", <code>{entry.id}</code>],
            ]}
          />
        </div>
      )}
    </li>
  );
}
