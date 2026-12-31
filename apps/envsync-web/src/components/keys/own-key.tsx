import { Icon } from "@/components/ui/icon";
import { Note } from "@/components/ui/states";

export const LockedValue = () => (
  <span className="locked-value" title="Only you can open this, with your private key">
    <Icon name="Lock" />
    Locked with your key
  </span>
);

export const OwnKeyNote = () => (
  <Note icon="Lock">
    Only you hold the key to this project, so EnvSync can't open its secrets. Use them on your own computer:{" "}
    <code>envsync run --private-key private_key.pem --command "npm start"</code>
  </Note>
);
