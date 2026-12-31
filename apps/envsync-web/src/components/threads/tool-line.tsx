import { Icon } from "@/components/ui/icon";
import type { ToolUse } from "@/lib/answer-stream";

const words = (name: string) => {
  const text = name.replaceAll("_", " ").trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
};

function about({ name, status, code, project }: ToolUse): [name: string, about: string] {
  if (code === "tool_not_allowed") return [words(name), "Threads can't change anything"];
  if (name === "list_projects") return ["Listed projects", status === "error" ? "It didn't work" : "Names only"];
  if (name !== "get_project") return [words(name), "It didn't work"];
  return ["Looked at a project", project ? `${project.name}, environment names only` : "It wasn't found"];
}

/** What a model looked up, or was refused. */
export function ToolLine({ tool }: { tool: ToolUse }) {
  if (tool.status === "running") return null;
  const [name, note] = about(tool);
  return (
    <span className="talk-tool" title={note}>
      <Icon name={tool.status === "error" ? "Denied" : "Approved"} />
      {name}: {note}
    </span>
  );
}
