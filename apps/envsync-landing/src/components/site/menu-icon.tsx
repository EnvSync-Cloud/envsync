import { GitHubMark, Icon } from "@/components/ui/icon";
import type { MenuItem } from "@/content/navigation";

export function MenuIcon({ name, className }: { name: MenuItem["icon"]; className: string }) {
  if (name === "GitHub") return <GitHubMark className={className} />;
  return <Icon name={name} strokeWidth={1.6} className={className} />;
}
