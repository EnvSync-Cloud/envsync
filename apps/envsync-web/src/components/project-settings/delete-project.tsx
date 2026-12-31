import { useNavigate } from "@tanstack/react-router";

import { Button } from "@/components/ui/button";
import { useAsk } from "@/components/ui/dialog";
import { Section } from "@/components/ui/states";
import { toast } from "@/components/ui/toast";
import { deleteProject } from "@/data/project-settings.functions";
import { count } from "@/lib/format";
import { useAct, useProject } from "@/lib/use-shell";

export function DeleteProject() {
  const { id, name, variableCount, secretCount, environments } = useProject();
  const act = useAct();
  const navigate = useNavigate();
  const [ask, question] = useAsk();
  const confirm = () =>
    ask({
      title: `Delete ${name}?`,
      body: "Its keys, history, requests and service tokens go too. This cannot be undone.",
      action: "Delete project",
      typed: name,
      run: async () => {
        const deleted = await act(async () => {
          await deleteProject({ data: id });
          // This page can't load again without its project, so it has to be left first.
          await navigate({ to: "/projects" });
        });
        if (deleted === false) return false;
        toast(`${name} deleted`);
      },
    });
  return (
    <Section id="delete" title="Delete project">
      <div className="card row-card">
        <p>
          This deletes {count(variableCount + secretCount, "key")} in {count(environments.length, "environment")},
          with their history.
        </p>
        <Button look="danger" onClick={confirm}>
          Delete project
        </Button>
      </div>
      {question}
    </Section>
  );
}
