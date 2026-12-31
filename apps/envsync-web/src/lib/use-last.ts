import { useState } from "react";

/** The newest value that was there, so a dialog keeps its words while it fades out. */
export function useLast<T>(value: T | null) {
  const [last, setLast] = useState(value);
  if (value !== null && value !== last) setLast(value);
  return value ?? last;
}
