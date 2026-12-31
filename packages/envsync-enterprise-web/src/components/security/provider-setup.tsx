import { Button, IconButton } from "@shell/components/ui/button";
import { Facts, Note } from "@shell/components/ui/states";
import { copy, saveFile } from "@shell/lib/copy";

type Addresses = { address: string; name: string; signIn: string; metadata: string };
type Props = { addresses: Addresses; metadata: string; open: boolean };

/** What an admin copies into Okta or another provider. */
export function ProviderSetup({ addresses, metadata, open }: Props) {
  const rows = [
    ["Address to paste at your provider", addresses.address, "address"],
    ["Our name there", addresses.name, "name"],
    ["Sign-in address", addresses.signIn, "sign-in address"],
    ["Metadata address", addresses.metadata, "metadata address"],
  ] as const;
  return (
    <div className="strip setup">
      <details open={open || undefined}>
        <summary>What to give your provider</summary>
        <Facts
          facts={rows.map(([label, value, what]) => [
            label,
            <>
              <code className="cut" title={value}>
                {value}
              </code>
              <IconButton icon="Copy" label={`Copy the ${what}`} onClick={() => copy(value, label)} />
            </>,
          ])}
        />
        <Button icon="Import" onClick={() => saveFile("envsync-metadata.xml", metadata, "application/xml")}>
          Download metadata
        </Button>
      </details>
      <Note icon="Human sponsor">
        Someone who signs in this way for the first time joins as a Developer. Groups at your provider don't
        change roles, so set those in Users. A sign-in lasts 8 hours. Signing in with a password keeps
        working.
      </Note>
    </div>
  );
}
