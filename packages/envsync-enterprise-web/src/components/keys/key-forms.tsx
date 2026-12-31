import { QuickForm, required } from "@shell/components/ui/quick-form";
import { Note } from "@shell/components/ui/states";
import { useAct } from "@shell/lib/use-shell";

import { editKey, type Keys, pointAtKey } from "../../data/key-management.functions";
import { Changes } from "./changes";
import { cloudOf, clouds, signInHint, signInProblem } from "./key-setup";

type Props = { open: boolean; onClose: () => void };

export function OwnKeyForm({ open, onClose }: Props) {
  const act = useAct();
  return (
    <QuickForm
      open={open}
      onClose={onClose}
      title="Use your own key"
      note="The key stays in your cloud account. EnvSync asks it to unlock things, and you can stop that at any time."
      submit="Next"
      start={() => ({ source: "aws-kms", ref: "", region: "", signIn: "" })}
      fields={[
        { id: "source", label: "Where the key is", as: "tabs", options: clouds },
        {
          id: "ref",
          label: "Key",
          as: "code",
          placeholder: "Paste its full name",
          hint: ({ source }) => (
            <>
              Like <code>{cloudOf(source)?.example}</code>
            </>
          ),
          check: required("ref", "Copy the key's full name from your cloud console."),
        },
        {
          id: "region",
          label: "Region",
          as: "code",
          show: ({ source }) => source === "aws-kms",
          placeholder: "ap-south-1",
          check: required("region", "Which region is it in?"),
        },
        {
          id: "signIn",
          label: "Sign-in for EnvSync",
          as: "secret",
          hint: ({ source }) => signInHint(source),
          check: ({ source, signIn }) => signInProblem(source, signIn),
        },
      ]}
      onSave={({ source, ref, region, signIn }) =>
        act(
          () =>
            pointAtKey({
              data: {
                source,
                ref: ref.trim(),
                region: source === "aws-kms" ? region.trim() : null,
                signIn: signIn.trim(),
              },
            }),
          {
            done: "Next, check that it works",
            description: "Nothing changes until you start using it.",
          },
        )
      }
    >
      {() => (
        <Note icon="Warn" tone="warn">
          If you later delete this key in your cloud, nobody can open your secrets again, EnvSync included.
        </Note>
      )}
    </QuickForm>
  );
}

export function EditKeyForm({ open, onClose, keys }: Props & { keys: Keys }) {
  const act = useAct();
  const { source } = keys;
  const before = keys.region ?? "";
  return (
    <QuickForm
      open={open}
      onClose={onClose}
      title="Edit your key's settings"
      submit="Save"
      start={() => ({ region: before, signIn: "" })}
      fields={[
        {
          id: "region",
          label: "Region",
          as: "code",
          show: () => source === "aws-kms",
          check: required("region", "Which region is it in?"),
        },
        {
          id: "signIn",
          label: "New sign-in for EnvSync",
          as: "secret",
          placeholder: "Leave empty to keep the current one",
          check: ({ signIn }) => !!signIn.trim() && signInProblem(source, signIn),
        },
      ]}
      onSave={({ region, signIn }) => {
        const next = { region: region.trim() || null, signIn: signIn.trim() };
        if (next.region === keys.region && !next.signIn) return;
        return act(() => editKey({ data: next }), { done: "Saved" });
      }}
    >
      {({ region, signIn }) => (
        <Changes
          list={[
            ["Region", before, region],
            ["Sign-in", null, signIn ? "New value" : null],
          ]}
        />
      )}
    </QuickForm>
  );
}
