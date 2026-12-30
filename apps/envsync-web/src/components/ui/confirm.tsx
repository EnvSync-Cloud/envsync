import { useCallback, useEffect, useState } from "react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { buttonVariants } from "@/components/ui/button";

export interface ConfirmOptions {
  /** A question that names the thing, such as "Delete team Payments?" */
  title: string;
  /** What stops working, and whether it can be undone. */
  description: string;
  /** The verb on the button, such as "Delete team". */
  action: string;
  cancel?: string;
  tone?: "danger" | "default";
}

type Pending = ConfirmOptions & { resolve: (confirmed: boolean) => void };

let show: ((pending: Pending) => void) | null = null;

/** Ask before a step that cannot be undone. Resolves to false when the person backs out. */
export function confirmAction(options: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    if (show) show({ ...options, resolve });
    else resolve(false);
  });
}

/** Mounted once in App. Draws the question that confirmAction asks. */
export function ConfirmHost() {
  const [pending, setPending] = useState<Pending | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    show = (next) => {
      setPending((previous) => {
        previous?.resolve(false);
        return next;
      });
      setOpen(true);
    };
    return () => {
      show = null;
    };
  }, []);

  const answer = useCallback(
    (confirmed: boolean) => {
      // The words stay in place while the dialog fades out. A promise settles only once.
      pending?.resolve(confirmed);
      setOpen(false);
    },
    [pending],
  );

  return (
    <AlertDialog open={open} onOpenChange={(next) => { if (!next) answer(false); }}>
      <AlertDialogContent className="border-border bg-card">
        <AlertDialogHeader>
          <AlertDialogTitle className="break-words text-foreground">{pending?.title}</AlertDialogTitle>
          <AlertDialogDescription>{pending?.description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{pending?.cancel ?? "Cancel"}</AlertDialogCancel>
          <AlertDialogAction
            data-testid="confirm-action"
            className={pending?.tone === "default" ? undefined : buttonVariants({ variant: "destructive" })}
            onClick={() => answer(true)}
          >
            {pending?.action}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
