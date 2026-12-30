import { Button } from "@/components/ui/button";
import { FormDialog } from "@/components/ui/dialog";
import { Field, TextArea } from "@/components/ui/fields";
import { Segments } from "@/components/ui/pick";
import { useForm } from "@/components/ui/quick-form";
import { Note } from "@/components/ui/states";
import { type GpgKey, type SignMode, signText, verifyText } from "@/data/gpg-keys.functions";
import { copy } from "@/lib/copy";
import { useLast } from "@/lib/use-last";
import { useAct } from "@/lib/use-shell";

const MODES: Record<SignMode, string> = {
  text: "A separate signature. Line endings may change on the way.",
  binary: "A separate signature over the exact bytes, for files.",
  clearsign: "The text and its signature in one block, readable by anyone.",
};

export function SignWithKey({ signer, onClose }: { signer: GpgKey | null; onClose: () => void }) {
  const act = useAct();
  const last = useLast(signer);
  const { form, set } = useForm(signer !== null, () => ({ text: "", signature: "", mode: "text" as SignMode }));
  const { text, signature, mode } = form;
  const submit = async () => {
    if (!signer) return false;
    const made = await act(() => signText({ data: { id: signer.id, text, mode } }));
    if (made) set({ signature: made });
    return false;
  };
  return (
    <FormDialog
      open={signer !== null}
      onClose={onClose}
      title={`Sign with ${last?.name}`}
      submit={signature ? undefined : "Sign"}
      secondary={
        signature && (
          <Button icon="Copy" onClick={() => copy(signature, "Signature")}>
            Copy signature
          </Button>
        )
      }
      blocked={!text.trim()}
      onSubmit={submit}
    >
      <Segments
        label="How to sign"
        value={mode}
        onPick={(next) => set({ mode: next, signature: "" })}
        options={[
          { value: "text", label: "Text" },
          { value: "binary", label: "Binary" },
          { value: "clearsign", label: "Clear text" },
        ]}
      />
      <p className="dim">{MODES[mode]}</p>
      <TextArea
        label="Text"
        mono
        autoFocus
        value={text}
        onChange={(next) => set({ text: next, signature: "" })}
      />
      {signature && (
        <Field label="Signature">
          <code className="once" style={{ whiteSpace: "pre-wrap" }}>
            {signature}
          </code>
        </Field>
      )}
    </FormDialog>
  );
}

export function VerifySignature({ open, onClose }: { open: boolean; onClose: () => void }) {
  const act = useAct();
  const { form, set } = useForm(open, () => ({ text: "", signature: "", matches: null as boolean | null }));
  const { text, signature, matches } = form;
  const submit = async () => {
    // Wrapped, because a plain false is how `act` says that the call failed.
    const found = await act(async () => ({ valid: await verifyText({ data: { text, signature } }) }));
    if (found) set({ matches: found.valid });
    return false;
  };
  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title="Verify a signature"
      submit="Verify"
      blocked={!text.trim() || !signature.trim()}
      onSubmit={submit}
    >
      <TextArea
        label="Text"
        mono
        autoFocus
        value={text}
        onChange={(next) => set({ text: next, matches: null })}
      />
      <TextArea
        label="Signature"
        mono
        value={signature}
        onChange={(next) => set({ signature: next, matches: null })}
      />
      <div aria-live="polite">
        {matches !== null && (
          <Note icon={matches ? "Approved" : "Denied"} tone={matches ? undefined : "bad"}>
            {matches
              ? "It matches. One of your keys signed exactly this text."
              : "It doesn't match. The text changed, or another key signed it."}
          </Note>
        )}
      </div>
    </FormDialog>
  );
}
