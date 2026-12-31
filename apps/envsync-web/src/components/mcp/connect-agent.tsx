import { IconButton } from "@/components/ui/button";
import { FormDialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/fields";
import { Note } from "@/components/ui/states";
import { copy } from "@/lib/copy";

const START = "Set up EnvSync for this project. Run envsync onboard --json and wait for it to finish.";

const CopyBox = ({ text, name }: { text: string; name: string }) => (
  <span className="value-box">
    <code>{text}</code>
    <IconButton icon="Copy" label={`Copy the ${name.toLowerCase()}`} onClick={() => copy(text, name)} />
  </span>
);

type Props = { open: boolean; onClose: () => void; address: string; joining: boolean };

export const ConnectAgent = ({ open, onClose, address, joining }: Props) => (
  <FormDialog
    open={open}
    onClose={onClose}
    title="Connect an agent"
    note="For Claude Code, Cursor and other coding agents."
  >
    <Field
      label="New to EnvSync"
      hint="Paste this to your agent. It opens your browser once, then carries on by itself."
    >
      <CopyBox text={START} name="Message" />
    </Field>
    <Field
      label="Already have an account"
      hint="Add this address as an MCP server in your agent. It asks you to sign in the first time."
    >
      <CopyBox text={address} name="Address" />
    </Field>
    <Note icon="Policy">
      An agent connected this way sees names, never the value of a secret.{" "}
      {!joining && "Agent apps can't ask to join yet. An admin can turn that on here."}
    </Note>
  </FormDialog>
);
