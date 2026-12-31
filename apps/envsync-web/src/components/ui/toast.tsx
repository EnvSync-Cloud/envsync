import { Toast } from "@base-ui/react/toast";

import { Icon, type IconName } from "./icon";

type ToastData = { action?: { label: string; run: () => void } };
type Extra = { description?: string } & ToastData;

const manager = Toast.createToastManager<ToastData>();

const show = (type: "default" | "success" | "error") => (title: string, extra: Extra = {}) => {
  const { description, action } = extra;
  manager.add({
    title,
    description,
    type,
    data: { action },
    priority: type === "error" ? "high" : "low",
  });
};

export const toast = Object.assign(show("default"), {
  success: show("success"),
  error: show("error"),
});

const ICON: Record<string, IconName> = { success: "Approved", error: "Warn", default: "Audit log" };

function List() {
  const { toasts, close } = Toast.useToastManager<ToastData>();
  return toasts.map((item, index) => {
    const action = item.data?.action;
    return (
      <Toast.Root key={item.id} toast={item} className="toast" data-front={index === 0 ? "" : undefined}>
        <Icon name={ICON[item.type ?? "default"] ?? "Audit log"} />
        <div>
          <Toast.Title render={<p />} data-slot="toast-title" />
          <Toast.Description data-slot="toast-description" />
        </div>
        {action && (
          <button
            type="button"
            className="btn"
            data-look="line"
            onClick={() => {
              close(item.id);
              action.run();
            }}
          >
            {action.label}
          </button>
        )}
        <Toast.Close className="icon-btn" aria-label="Dismiss">
          <Icon name="Close" />
        </Toast.Close>
      </Toast.Root>
    );
  });
}

export const Toasts = () => (
  <Toast.Provider toastManager={manager}>
    <Toast.Portal>
      <Toast.Viewport className="toasts">
        <List />
      </Toast.Viewport>
    </Toast.Portal>
  </Toast.Provider>
);
