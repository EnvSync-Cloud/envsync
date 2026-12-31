import { useState } from "react";

/** What a dialog is about. Keeps the words in place while the dialog fades out. */
export function useKept<T>(open: boolean, value: T) {
  const [kept, setKept] = useState(value);
  if (open && kept !== value) setKept(value);
  return open ? value : kept;
}
