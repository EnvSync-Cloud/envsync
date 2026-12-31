import { AlertDialog } from "@base-ui/react/alert-dialog";
import { Dialog } from "@base-ui/react/dialog";
import { Drawer } from "@base-ui/react/drawer";
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";

import { copy } from "@/lib/copy";
import { useBusy } from "@/lib/use-busy";

import { Button } from "./button";
import { Field, TextField } from "./fields";
import { Icon } from "./icon";

const FIRST_FIELD = ".modal-body :is(input, textarea, button):not(:disabled)";

/** On a touch screen, focusing a field would cover the dialog with the keyboard. */
function firstField(form: HTMLElement | null) {
  if (!form || matchMedia("(pointer: coarse)").matches) return true;
  return form.querySelector<HTMLElement>("[data-autofocus]") ?? form.querySelector<HTMLElement>(FIRST_FIELD) ?? true;
}

type FormDialogProps = {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  note?: ReactNode;
  children?: ReactNode;
  /** The main button's words. Without them the dialog only shows something. */
  submit?: string;
  /** Resolve to false to keep the dialog open, with focus on the first field that needs fixing. */
  onSubmit?: () => Promise<boolean | void> | boolean | void;
  blocked?: boolean;
  wide?: boolean;
  secondary?: ReactNode;
};

export function FormDialog(props: FormDialogProps) {
  const { open, onClose, title, note, children, submit, onSubmit, blocked, wide, secondary } = props;
  const [busy, run] = useBusy();
  const form = useRef<HTMLFormElement>(null);
  const send = (event: FormEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (blocked || !onSubmit) return;
    void run(async () => {
      if ((await onSubmit()) !== false) return onClose();
      requestAnimationFrame(() =>
        form.current
          ?.querySelector<HTMLElement>('[aria-invalid="true"], [data-bad] :is(button, input, textarea)')
          ?.focus(),
      );
    });
  };
  return (
    <Dialog.Root open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <Dialog.Portal>
        <Dialog.Backdrop className="backdrop" />
        <Dialog.Popup className="modal" data-wide={wide || undefined} initialFocus={() => firstField(form.current)}>
          <form
            ref={form}
            noValidate
            onSubmit={send}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) form.current?.requestSubmit();
            }}
          >
            <header>
              <div>
                <Dialog.Title>{title}</Dialog.Title>
                {note && <Dialog.Description>{note}</Dialog.Description>}
              </div>
              <Dialog.Close className="icon-btn" aria-label="Close">
                <Icon name="Close" />
              </Dialog.Close>
            </header>
            <div className="modal-body">{children}</div>
            {(submit || secondary) && (
              <footer>
                {secondary}
                <Dialog.Close className="btn" data-look="ghost">
                  {submit ? "Cancel" : "Close"}
                </Dialog.Close>
                {submit && (
                  <Button type="submit" look="main" disabled={blocked} busy={busy && "Working…"}>
                    {submit}
                  </Button>
                )}
              </footer>
            )}
          </form>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

type ConfirmProps = {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  action: string;
  /** Resolve to false to keep the question open. */
  onConfirm: () => Promise<boolean | void> | boolean | void;
  /** Has to be typed first, for things that can't be brought back. */
  typed?: string;
  danger?: boolean;
};

export function Confirm(props: ConfirmProps) {
  const { open, onClose, title, children, action, onConfirm, typed, danger = true } = props;
  const [busy, run] = useBusy();
  const [text, setText] = useState("");
  useEffect(() => {
    if (open) setText("");
  }, [open]);
  const blocked = typed !== undefined && text !== typed;
  return (
    <AlertDialog.Root open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="backdrop" />
        <AlertDialog.Popup className="modal" data-small>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              event.stopPropagation();
              if (!blocked) void run(async () => (await onConfirm()) !== false && onClose());
            }}
          >
            <header>
              <div>
                <AlertDialog.Title>{title}</AlertDialog.Title>
              </div>
            </header>
            <div className="modal-body">
              <AlertDialog.Description render={<div className="prose" />}>{children}</AlertDialog.Description>
              {typed !== undefined && (
                <TextField
                  label={
                    <>
                      Type <code>{typed}</code> to confirm
                    </>
                  }
                  value={text}
                  onChange={setText}
                  mono
                />
              )}
            </div>
            <footer>
              <AlertDialog.Close className="btn" data-look="ghost">
                Cancel
              </AlertDialog.Close>
              <Button
                type="submit"
                look={danger ? "danger" : "main"}
                disabled={blocked}
                busy={busy && "Working…"}
              >
                {action}
              </Button>
            </footer>
          </form>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

export type Question = {
  title: string;
  body: ReactNode;
  action: string;
  run: () => Promise<boolean | void> | boolean | void;
  typed?: string;
  /** For a step that isn't destructive. */
  calm?: boolean;
};

/** `ask({...})` opens one shared confirmation. Render the returned element once on the page. */
export function useAsk() {
  const [question, setQuestion] = useState<Question | null>(null);
  // Keeps the words in place while the dialog fades out.
  const [last, setLast] = useState<Question | null>(null);
  const ask = (next: Question) => {
    setLast(next);
    setQuestion(next);
  };
  const element = (
    <Confirm
      open={question !== null}
      onClose={() => setQuestion(null)}
      title={last?.title ?? ""}
      action={last?.action ?? ""}
      typed={last?.typed}
      danger={!last?.calm}
      onConfirm={() => last?.run()}
    >
      {typeof last?.body === "string" ? <p>{last.body}</p> : last?.body}
    </Confirm>
  );
  return [ask, element] as const;
}

type OnceProps = { title: string; note: string; label: string; value: string | null; onClose: () => void };

/** A new key or token, shown this one time. A press outside doesn't close it. */
export function OnceDialog({ title, note, label, value, onClose }: OnceProps) {
  return (
    <Dialog.Root open={value !== null} disablePointerDismissal onOpenChange={(next) => !next && onClose()}>
      <Dialog.Portal>
        <Dialog.Backdrop className="backdrop" />
        <Dialog.Popup className="modal">
          <header>
            <div>
              <Dialog.Title>{title}</Dialog.Title>
              <Dialog.Description>{note}</Dialog.Description>
            </div>
          </header>
          <div className="modal-body">
            <Field label={label}>
              <code className="once hdx-mask">{value}</code>
            </Field>
          </div>
          <footer>
            <Dialog.Close className="btn" data-look="ghost">
              I've saved it
            </Dialog.Close>
            <Button look="main" icon="Copy" onClick={() => value && copy(value, label)}>
              Copy
            </Button>
          </footer>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

type SheetProps = {
  open: boolean;
  onClose: () => void;
  side: "left" | "right" | "bottom";
  label: string;
  className?: string;
  children: ReactNode;
};

const SWIPE = { left: "left", right: "right", bottom: "down" } as const;

export function Sheet({ open, onClose, side, label, className = "sheet", children }: SheetProps) {
  return (
    <Drawer.Root open={open} swipeDirection={SWIPE[side]} onOpenChange={(next) => !next && onClose()}>
      <Drawer.Portal>
        <Drawer.Backdrop className="backdrop" />
        <Drawer.Viewport className="sheet-stage">
          <Drawer.Popup className={className} data-side={side}>
            <Drawer.Title className="sr-only">{label}</Drawer.Title>
            {children}
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
