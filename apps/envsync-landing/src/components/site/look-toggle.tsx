import { Icon } from "@/components/ui/icon";
import { setLook, useLook } from "@/lib/look";

export function LookToggle({ className = "" }: { className?: string }) {
  const look = useLook();
  const other = look === "dark" ? "light" : "dark";
  return (
    <button
      type="button"
      aria-label={`Switch to ${other} mode`}
      title={`Switch to ${other} mode`}
      onClick={() => setLook(other)}
      className={`grid size-11 cursor-pointer place-items-center rounded-full transition-[transform] duration-160 ease-quint hover:text-muted active:transform-[scale(0.94)] ${className}`}
    >
      <Icon
        name="Look"
        className={`size-5.5 transition-[rotate] duration-450 ease-in-out ${look === "light" ? "rotate-180" : ""}`}
      />
    </button>
  );
}
