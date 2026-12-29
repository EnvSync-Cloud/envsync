import { useState } from "react";

import { errorMessage } from "@/lib/api";

interface State<Result> {
  busy: boolean;
  error?: string;
  data?: Result;
}

export function useRequest<Args extends unknown[], Result>(
  send: (...args: Args) => Promise<Result>,
) {
  const [state, setState] = useState<State<Result>>({ busy: false });
  return {
    ...state,
    reset: () => setState({ busy: false }),
    run: async (...args: Args) => {
      setState({ busy: true });
      try {
        setState({ busy: false, data: await send(...args) });
      } catch (error) {
        setState({ busy: false, error: errorMessage(error) });
      }
    },
  };
}
