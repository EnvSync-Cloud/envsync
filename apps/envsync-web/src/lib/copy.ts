import { toast } from "@/components/ui/toast";

export async function copy(text: string, name: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`${name} copied`);
    return true;
  } catch {
    toast.error(`${name} couldn't be copied. Your browser blocked it.`);
    return false;
  }
}

/** Copies a value that is still on its way, which Safari allows only when the press starts it. */
export async function copyLater(load: () => Promise<string>, name: string) {
  try {
    if (typeof ClipboardItem === "undefined") return copy(await load(), name);
    const blob = load().then((text) => new Blob([text], { type: "text/plain" }));
    await navigator.clipboard.write([new ClipboardItem({ "text/plain": blob })]);
    toast.success(`${name} copied`);
    return true;
  } catch {
    toast.error(`${name} couldn't be copied. Try again.`);
    return false;
  }
}

export function saveFile(filename: string, text: string, type = "text/plain;charset=utf-8") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  Object.assign(document.createElement("a"), { href: url, download: filename }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
