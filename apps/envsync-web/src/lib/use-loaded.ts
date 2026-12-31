import { useEffect, useState } from "react";

import { messageOf } from "./app-error";

type Found<T> = { id: string | null; data?: T; problem?: string };

/**
 * Asks the server for something once `id` is known. A new `version` asks again and keeps the old
 * answer on screen until the next one arrives.
 */
export function useLoaded<T>(id: string | null, version: unknown, load: () => Promise<T>) {
  const [found, setFound] = useState<Found<T>>({ id: null });
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (id === null) return;
    let left = false;
    load().then(
      (data) => !left && setFound({ id, data }),
      (error) => !left && setFound({ id, problem: messageOf(error) }),
    );
    return () => {
      left = true;
    };
  }, [id, version, tries]);
  const { data, problem } = found.id === id ? found : ({ id } as Found<T>);
  const retry = () => {
    setFound({ id: null });
    setTries(tries + 1);
  };
  return { data, problem, retry };
}
