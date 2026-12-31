import { isHttps } from "@/components/ui/quick-form";
import type { Provider, ProviderInput } from "@/data/ai-providers.functions";
import { hostOf, type Maker } from "@/lib/ai-providers";

export type ProviderForm = {
  name: string;
  address: string;
  key: string;
  models: string;
  project: string;
  role: string;
  limit: string;
  into: string;
  out: string;
  stepUp: boolean;
};

/** These companies' own APIs, which speak a language EnvSync doesn't. */
const OWN_APIS = /(^|\.)(generativelanguage\.googleapis\.com|api\.cohere\.(ai|com))$/;
const PRIVATE = /^[^.]+$|\.(internal|local|lan|corp|localhost)$|^(10|127|192\.168|172\.(1[6-9]|2\d|3[01]))\./i;
export const isPrivate = (host: string) => PRIVATE.test(host);

/** True for text that is there but isn't an amount. */
export const isBadNumber = (text: string) => text.trim() !== "" && !(Number(text) >= 0);

export const EVERY_PROJECT = "all";
export const ANY_ROLE = "any";

export function formOf(now: Provider | null): ProviderForm {
  const [price] = now?.prices ?? [];
  return {
    name: now?.name ?? "",
    address: now?.address ?? "",
    key: "",
    models: now?.models.join(", ") ?? "",
    project: now?.project ?? EVERY_PROJECT,
    role: now?.role ?? ANY_ROLE,
    limit: now ? String(now.limit) : "",
    into: price ? String(price.into) : "",
    out: price ? String(price.out) : "",
    stepUp: now?.stepUp ?? false,
  };
}

/** The first free name, such as "OpenAI 2". */
export function freeName(maker: Maker, taken: string[]) {
  const name = maker.id === "openai-compatible" ? "My models" : maker.name;
  let free = name;
  for (let next = 2; taken.includes(free); next++) free = `${name} ${next}`;
  return free;
}

const modelsOf = (text: string) => [...new Set(text.split(",").map((name) => name.trim()).filter(Boolean))];

const priceProblem = (text: string) =>
  isBadNumber(text) ? "Use a number, like 3." : !(Number(text) > 0) && "Enter the price, like 3. The limit is counted with it.";

/** What still has to change, by field. `closed` is an address inside a private network that nobody allowed yet. */
export function problemsOf(form: ProviderForm, now: Provider | null, taken: string[], closed: boolean) {
  const host = hostOf(form.address);
  const name = form.name.trim();
  return {
    key: !now && !form.key.trim() && "Paste the key from your provider.",
    models: !modelsOf(form.models).length && "Name at least one model.",
    limit: !(Number(form.limit) > 0) && "Enter a daily limit, like 12.",
    into: priceProblem(form.into),
    out: priceProblem(form.out),
    address:
      (!isHttps(form.address) && "Use a full address that starts with https://") ||
      (OWN_APIS.test(host) &&
        "This is the company's own API, which EnvSync can't call yet. Use an address that works like OpenAI's.") ||
      (closed && "This server is inside a private network. Allow it below to go on."),
    name:
      (!name && "Give it a name.") ||
      (name !== now?.name && taken.includes(name) && "Another provider has this name. Try a different one."),
  };
}

/** One price goes to every model, except to those that keep a price of their own. */
export function toInput(form: ProviderForm, maker: string, now: Provider | null): ProviderInput {
  const models = modelsOf(form.models);
  const before = formOf(now);
  const same = form.into === before.into && form.out === before.out;
  return {
    name: form.name.trim(),
    maker,
    address: form.address.trim(),
    key: form.key.trim() || undefined,
    models,
    prices: models.map(
      (model) =>
        (same && now?.prices.find((one) => one.model === model)) || {
          model,
          into: Number(form.into),
          out: Number(form.out),
        },
    ),
    project: form.project === EVERY_PROJECT ? null : form.project,
    role: form.role === ANY_ROLE ? null : form.role,
    limit: Number(form.limit),
    stepUp: form.stepUp,
  };
}
