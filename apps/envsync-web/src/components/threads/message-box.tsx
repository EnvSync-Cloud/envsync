import type { RefObject } from "react";

import { Button } from "@/components/ui/button";
import { Pick } from "@/components/ui/pick";
import type { Talker } from "@/data/threads.functions";
import { useShell } from "@/lib/use-shell";

type Props = {
  field: RefObject<HTMLTextAreaElement | null>;
  text: string;
  onText: (text: string) => void;
  onSend: () => void;
  onStop: () => void;
  busy: boolean;
  blocked: boolean;
  project: string | null;
  onProject: (id: string | null) => void;
  talkers: Talker[];
  /** The provider's id and the model, as `choiceOf` writes them. */
  model: string;
  onModel: (choice: string) => void;
};

export const choiceOf = (talker: Talker, model: string) => `${talker.id}/${model}`;

export function MessageBox(props: Props) {
  const { field, text, onText, onSend, onStop, busy, blocked, project, onProject, talkers, model, onModel } = props;
  const { projects } = useShell();
  const models = talkers.flatMap((one) =>
    one.models.map((name) => ({
      value: choiceOf(one, name),
      label: name,
      hint: one.isDefault ? `${one.name}, default` : one.name,
    })),
  );
  return (
    <form
      className="talk-box"
      onSubmit={(event) => {
        event.preventDefault();
        onSend();
      }}
    >
      <textarea
        ref={field}
        rows={2}
        value={text}
        maxLength={16_000}
        aria-label="Message"
        placeholder="Ask about your projects"
        onChange={(event) => onText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          onSend();
        }}
      />
      <div>
        {projects.length > 0 && (
          <Pick
            bare
            icon="Project"
            label="Project it looks at"
            value={project ?? "all"}
            onPick={(id) => onProject(id === "all" ? null : id)}
            options={[
              { value: "all", label: "Every project" },
              ...projects.map(({ id, name }) => ({ value: id, label: name })),
            ]}
          />
        )}
        {models.length > 0 && <Pick bare label="Model" value={model} onPick={onModel} options={models} />}
        {busy ? (
          <Button onClick={onStop}>Stop</Button>
        ) : (
          <Button type="submit" disabled={blocked || !text.trim()}>
            Send
          </Button>
        )}
      </div>
    </form>
  );
}
