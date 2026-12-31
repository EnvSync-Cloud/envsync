import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { type ActivityFilters, checkLog, type Entry, exportActivity } from "@/data/activity.functions";
import { messageOf } from "@/lib/app-error";
import { saveFile } from "@/lib/copy";
import { count } from "@/lib/format";
import { useBusy } from "@/lib/use-busy";

import { toCsv } from "./csv";

export type EntryWords = { person: string; action: string; on: string; details: string };

type ActivityActionsProps = {
  filters: ActivityFilters;
  /** Whether there is anything to check or export. */
  hasEntries: boolean;
  words: (entry: Entry) => EntryWords;
};

const today = () => {
  const now = new Date();
  const parts = [now.getFullYear(), now.getMonth() + 1, now.getDate()];
  return parts.map((part) => String(part).padStart(2, "0")).join("-");
};

export function ActivityActions({ filters, hasEntries, words }: ActivityActionsProps) {
  const [checking, runCheck] = useBusy();
  const [exporting, runExport] = useBusy();

  const check = async () => {
    try {
      const { lines, more, changed, missing } = await checkLog();
      const these = more ? `newest ${count(lines, "line")}` : count(lines, "line");
      if (changed || missing) {
        const problems = [
          changed && `${count(changed, "line")} ${changed === 1 ? "was" : "were"} changed`,
          missing && `${count(missing, "line")} ${missing === 1 ? "follows" : "follow"} one that is gone`,
        ];
        toast.error("The log isn't complete", {
          description: `Of the ${these}, ${problems.filter(Boolean).join(", and ")}.`,
        });
        return;
      }
      toast.success("The log is complete", {
        description: `None of the ${these} was changed, and none in between is missing.`,
      });
    } catch (error) {
      toast.error("The log couldn't be checked", { description: messageOf(error) });
    }
  };

  const save = async () => {
    try {
      const { entries, more } = await exportActivity({ data: filters });
      const rows = entries.map((entry) => {
        const { person, action, on, details } = words(entry);
        return [new Date(entry.at).toISOString(), person, action, on, details];
      });
      const csv = toCsv(["Time", "Person", "Action", "On", "Details"], rows);
      saveFile(`envsync-activity-${today()}.csv`, csv, "text/csv;charset=utf-8");
      toast.success(`${count(entries.length, "event")} exported`, {
        description: more ? "Those are the newest ones. Pick a shorter time for the older ones." : undefined,
      });
    } catch (error) {
      toast.error("The events couldn't be exported", { description: messageOf(error) });
    }
  };

  return (
    <>
      <Button
        icon="Approved"
        busy={checking && "Checking…"}
        disabled={!hasEntries}
        onClick={() => void runCheck(check)}
      >
        Check the log
      </Button>
      <Button
        icon="Export"
        busy={exporting && "Exporting…"}
        disabled={!hasEntries}
        onClick={() => void runExport(save)}
      >
        Export as CSV
      </Button>
    </>
  );
}
