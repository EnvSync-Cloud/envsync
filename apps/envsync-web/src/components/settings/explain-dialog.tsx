import { FormDialog } from "@/components/ui/dialog";

import { useKept } from "./use-kept";

export type Explanation = { title: string; body: string };

/** Says why something can't be done, with nothing to do but close it. */
export function ExplainDialog({ about, onClose }: { about: Explanation | null; onClose: () => void }) {
  const open = about !== null;
  const shown = useKept(open, about);
  return (
    <FormDialog open={open} onClose={onClose} title={shown?.title} secondary={<span />}>
      <p className="prose">{shown?.body}</p>
    </FormDialog>
  );
}
