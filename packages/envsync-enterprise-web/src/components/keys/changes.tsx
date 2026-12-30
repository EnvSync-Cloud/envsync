import { Icon } from "@shell/components/ui/icon";

type Change = [label: string, before: string | null, after: string | null];

/** What saving a form is about to change. Without a value before, only the new one shows. */
export function Changes({ list }: { list: Change[] }) {
  const changed = list.filter(([, before, after]) => after !== null && before !== after);
  if (!changed.length) return null;
  return (
    <div className="changes" aria-live="polite">
      <small>What will change</small>
      {changed.map(([label, before, after]) => (
        <div key={label}>
          <span>{label}</span>
          <span>
            {before !== null && (
              <>
                <s>{before || "Empty"}</s>
                <Icon name="Next" />
              </>
            )}
            <b>{after || "Empty"}</b>
          </span>
        </div>
      ))}
    </div>
  );
}
