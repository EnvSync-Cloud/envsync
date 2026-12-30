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
import { registerConfirmHost, type PendingConfirm } from "@/lib/confirm-action";

/** Mounted once in App. Draws the question that confirmAction asks. */
export function ConfirmHost() {
  const [pending, setPending] = useState<PendingConfirm | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(
    () =>
      registerConfirmHost((next) => {
        setPending((previous) => {
          previous?.resolve(false);
          return next;
        });
        setOpen(true);
      }),
    [],
  );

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
