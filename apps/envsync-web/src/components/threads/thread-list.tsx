import { Menu } from "@/components/ui/menu";
import { Time } from "@/components/ui/marks";
import type { Thread } from "@/data/threads.functions";

type Props = {
  threads: Thread[];
  current: string | null;
  onOpen: (id: string) => void;
  onDelete: (thread: Thread) => void;
};

export function ThreadList({ threads, current, onOpen, onDelete }: Props) {
  return (
    <nav className="talk-list" aria-label="Threads">
      {threads.map((thread) => (
        <div key={thread.id} data-on={thread.id === current || undefined}>
          <button type="button" aria-current={thread.id === current ? "true" : undefined} onClick={() => onOpen(thread.id)}>
            <span className="cut">{thread.title}</span>
            <small>
              <Time at={thread.at} />
            </small>
          </button>
          <Menu
            label={`More for ${thread.title}`}
            acts={[{ label: "Delete", icon: "Trash", danger: true, run: () => onDelete(thread) }]}
          />
        </div>
      ))}
      {!threads.length && <p className="dim">Your threads show here. Only you can see them.</p>}
    </nav>
  );
}
