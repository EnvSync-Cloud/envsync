type FieldChange = { field?: string; before?: string | null; after?: string | null; rollback?: boolean };
export type Edit = {
  id: string;
  revision: number;
  actor: string | null;
  time: string;
  field_changes: readonly FieldChange[];
  restores_value: boolean;
};

const names: Record<string, string> = { name: "Name", description: "Note", value: "Value" };

/** The parts of a secret that one change touched. */
const touched = ({ field_changes: changes, restores_value: value }: Edit) => {
  const fields = changes.flatMap(({ field }) => (field && field !== "value" && field in names ? [field] : []));
  return value ? [...fields, "value"] : fields;
};

export function whatChanged(edit: Edit) {
  if (edit.field_changes.some(({ rollback }) => rollback)) return "Went back";
  const parts = touched(edit).map((field) => names[field]);
  return `${parts.join(", ") || "Nothing"} changed`;
}

/**
 * The API can only undo one change, which puts back what that change replaced. To go back past
 * several, the oldest change to each part has to be undone last. Newest first, like the edits.
 */
export function undoTo(edits: readonly Edit[], version: number): string[] {
  const after = edits.filter(({ revision }) => revision > version).sort((a, b) => a.revision - b.revision);
  const seen = new Set<string>();
  const needed = after.filter((edit) => {
    const fresh = touched(edit).filter((field) => !seen.has(field));
    fresh.forEach((field) => seen.add(field));
    return fresh.length > 0;
  });
  return needed.reverse().map(({ id }) => id);
}

/** What the secret was called at a version, for the words of the question. */
export function nameAt(edits: readonly Edit[], version: number, now: string) {
  const [renamed] = edits
    .filter(({ revision, field_changes: changes }) => revision > version && changes.some(({ field }) => field === "name"))
    .sort((a, b) => a.revision - b.revision);
  return renamed?.field_changes.find(({ field }) => field === "name")?.before ?? now;
}
