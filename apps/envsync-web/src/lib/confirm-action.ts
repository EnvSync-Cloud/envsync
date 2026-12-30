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

export type PendingConfirm = ConfirmOptions & { resolve: (confirmed: boolean) => void };

let show: ((pending: PendingConfirm) => void) | null = null;

/** ConfirmHost registers itself here. Returns the way to take it back. */
export function registerConfirmHost(handler: (pending: PendingConfirm) => void) {
  show = handler;
  return () => {
    if (show === handler) show = null;
  };
}

/** Ask before a step that cannot be undone. Resolves to false when the person backs out. */
export function confirmAction(options: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    if (show) show({ ...options, resolve });
    else resolve(false);
  });
}
