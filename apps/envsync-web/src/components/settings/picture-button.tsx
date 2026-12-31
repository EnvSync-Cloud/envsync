import { type ReactNode, useRef } from "react";

import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { PICTURE_TYPES, pictureForm, pictureProblem } from "@/lib/pictures";
import { useBusy } from "@/lib/use-busy";

type PictureButtonProps = {
  /** Names the hidden file input. */
  label: string;
  children: ReactNode;
  onPick: (form: FormData) => Promise<unknown>;
};

export function PictureButton({ label, children, onPick }: PictureButtonProps) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, run] = useBusy();
  const pick = (file: File | undefined) => {
    if (!file) return;
    const problem = pictureProblem(file);
    if (problem) return toast.error(problem.title, { description: problem.description });
    void run(() => onPick(pictureForm(file)));
  };
  return (
    <>
      <Button icon="Import" busy={busy && "Uploading…"} onClick={() => input.current?.click()}>
        {children}
      </Button>
      <input
        ref={input}
        type="file"
        accept={PICTURE_TYPES}
        hidden
        aria-label={label}
        onChange={(event) => {
          pick(event.target.files?.[0]);
          // Picking the same file again has to count as a change.
          event.target.value = "";
        }}
      />
    </>
  );
}
