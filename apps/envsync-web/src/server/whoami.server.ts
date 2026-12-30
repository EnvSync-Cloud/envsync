import "@tanstack/react-start/server-only";
import { getRequest } from "@tanstack/react-start/server";

import { api } from "./api.server";

type Me = ReturnType<typeof api.authentication.whoami>;
const asked = new WeakMap<Request, Me>();

/** Who is signed in, asked once for each request the server answers. */
export function whoami(): Me {
  const request = getRequest();
  const known = asked.get(request);
  if (known) return known;
  const me = api.authentication.whoami();
  asked.set(request, me);
  return me;
}

export const forgetWhoami = () => asked.delete(getRequest());
