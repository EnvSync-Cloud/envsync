import { Fragment, useState } from "react";

import { Keys } from "@/components/ui/button";
import { FormDialog } from "@/components/ui/dialog";
import { shortcuts } from "@/lib/signals";

const GROUPS: { name: string; keys: [keys: string[], what: string][] }[] = [
  {
    name: "Anywhere",
    keys: [
      [["mod+k"], "Search or jump to"],
      [["mod+b"], "Hide or show the sidebar"],
      [["/"], "Search this page"],
      [["c"], "Add or create"],
      [["?"], "This list"],
      [["g", "s"], "Go to Secrets"],
      [["g", "v"], "Go to Variables"],
      [["g", "a"], "Go to Approvals"],
      [["g", "r"], "Go to Recovery"],
      [["g", "p"], "Go to Projects"],
      [["g", "o"], "Go to the project overview"],
    ],
  },
  {
    name: "In a list",
    keys: [
      [["j"], "Next row"],
      [["k"], "Previous row"],
      [["enter"], "Open"],
      [["x"], "Select"],
      [["shift+arrowdown"], "Select as you go"],
      [["escape"], "Close or clear"],
    ],
  },
  {
    name: "On a key",
    keys: [
      [["e"], "Edit the value"],
      [["y"], "Copy the value"],
      [["1"], "First environment, then 2, 3"],
      [["mod+enter"], "Save"],
    ],
  },
  {
    name: "On a request",
    keys: [
      [["a"], "Approve"],
      [["r"], "Reject"],
    ],
  },
];

export function Shortcuts() {
  const [open, setOpen] = useState(false);
  shortcuts.useSignal(() => setOpen(true));
  return (
    <FormDialog open={open} onClose={() => setOpen(false)} title="Keyboard shortcuts" wide>
      <div className="help">
        {GROUPS.map((group) => (
          <section key={group.name}>
            <h3>{group.name}</h3>
            <dl>
              {group.keys.map(([keys, what]) => (
                <div key={what}>
                  <dt>{what}</dt>
                  <dd>
                    {keys.map((key) => (
                      <Fragment key={key}>
                        <Keys keys={key} />
                      </Fragment>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </FormDialog>
  );
}
