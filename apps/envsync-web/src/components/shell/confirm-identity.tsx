import { useState } from "react";

import { FormDialog } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { beginStepUp } from "@/data/step-up.functions";
import { messageOf } from "@/lib/app-error";
import { confirmIdentity } from "@/lib/signals";

/** Opens by itself when the API wants someone to sign in again before a sensitive step. */
export function ConfirmIdentity() {
  const [open, setOpen] = useState(false);
  confirmIdentity.useSignal(() => setOpen(true));
  return (
    <FormDialog
      open={open}
      onClose={() => setOpen(false)}
      title="Confirm it's you"
      note="This step needs you to sign in once more. You won't be asked again for five minutes."
      submit="Continue"
      onSubmit={async () => {
        try {
          location.assign(await beginStepUp({ data: location.pathname + location.search }));
        } catch (error) {
          toast.error("That didn't start", { description: messageOf(error) });
        }
        return false;
      }}
    >
      <p>You come back to this page afterwards. Then press the button again to finish what you started.</p>
    </FormDialog>
  );
}
