import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef } from "react";

import { Button } from "@/components/ui/button";
import type { Line } from "@/data/threads.functions";
import { projectPath } from "@/lib/nav";
import { useAccess } from "@/lib/use-shell";

import { AnswerText } from "./answer-text";
import { ToolLine } from "./tool-line";

const IDEAS = ["Which projects do we have?", "Which environments does this project have?"];

type Props = {
  /** Null before the first message of a new thread. */
  lines: Line[] | null;
  waits: boolean;
  project: string | null;
  onIdea: (text: string) => void;
};

export function Messages({ lines, waits, project, onIdea }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const last = lines?.at(-1);
  useEffect(() => {
    box.current?.scrollTo({ top: box.current.scrollHeight });
  }, [lines?.length, last?.text, last?.tools.length, waits]);
  return (
    <div className="talk-lines" ref={box} role="log" aria-label="Messages" aria-live="polite" tabIndex={0}>
      {!lines && (
        <div className="talk-hello">
          <h2>What do you want to know?</h2>
          <p>
            It can look up your projects and the names of their environments. It never sees a variable or a secret, and it
            can't change anything.
          </p>
          <div>
            {IDEAS.map((idea) => (
              <Button key={idea} onClick={() => onIdea(idea)}>
                {idea}
              </Button>
            ))}
          </div>
        </div>
      )}
      {lines?.map((line) => (
        <div className="talk-line" key={line.id} data-from={line.mine ? "me" : "model"}>
          <span className="sr-only">{line.mine ? "You" : "Model"}</span>
          {line.tools.map((tool) => (
            <ToolLine key={tool.id} tool={tool} />
          ))}
          {line.mine ? <p style={{ whiteSpace: "pre-wrap" }}>{line.text}</p> : <AnswerText text={line.text} />}
          {line.cut && <small className="dim">It stopped before the end.</small>}
          <NextStep line={line} project={project} />
        </div>
      ))}
      {waits && (
        <p className="talk-busy">
          <i className="spin" aria-hidden="true" />
          Looking it up
        </p>
      )}
    </div>
  );
}

/** Where someone can do what the model was refused. */
function NextStep({ line, project }: { line: Line; project: string | null }) {
  const can = useAccess();
  const navigate = useNavigate();
  const refused = line.tools.find((tool) => tool.code === "tool_not_allowed");
  if (!refused) return null;
  if (refused.name === "create_project") {
    return (
      can.projects && (
        <Button icon="Plus" onClick={() => navigate({ to: "/projects", search: { create: true } })}>
          Create project
        </Button>
      )
    );
  }
  return (
    can.requests &&
    project && (
      <Button
        icon="Request access"
        onClick={() => navigate({ to: projectPath(project, "approvals"), search: { create: true } } as never)}
      >
        Write a request
      </Button>
    )
  );
}
