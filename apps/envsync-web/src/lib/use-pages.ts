import { useState } from "react";

import { toast } from "@/components/ui/toast";

import { messageOf } from "./app-error";
import { useBusy } from "./use-busy";

export type PageOf<T> = { items: T[]; more: boolean };

/** A list that begins with what the loader sent and grows on request. New data from the loader starts it over. */
export function usePages<T extends { id: string }>(first: PageOf<T>, load: (page: number) => Promise<PageOf<T>>) {
  const [grown, setGrown] = useState({ first, page: 1, ...first });
  const [busy, run] = useBusy();
  const now = grown.first === first ? grown : { first, page: 1, ...first };
  const showMore = () =>
    run(async () => {
      try {
        const page = now.page + 1;
        const next = await load(page);
        // Something saved in the meantime moves the last rows of one page onto the next.
        const known = new Set(now.items.map((item) => item.id));
        const items = [...now.items, ...next.items.filter((item) => !known.has(item.id))];
        setGrown({ first, page, items, more: next.more });
      } catch (error) {
        toast.error("The rest couldn't be loaded", { description: messageOf(error) });
      }
    });
  return { items: now.items, more: now.more, busy, showMore };
}
