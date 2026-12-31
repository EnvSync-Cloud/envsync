export const clouds = [
  {
    value: "aws-kms",
    label: "AWS",
    example: "arn:aws:kms:ap-south-1:1234…:key/…",
    signIn: ["access_key_id", "secret_access_key"],
  },
  {
    value: "gcp-kms",
    label: "Google Cloud",
    example: "projects/…/cryptoKeys/…",
    signIn: ["type", "client_email", "private_key"],
  },
  {
    value: "azure-kv",
    label: "Azure",
    example: "https://….vault.azure.net/keys/…",
    signIn: ["tenant_id", "client_id", "client_secret"],
  },
];
export const cloudOf = (source: string) => clouds.find((cloud) => cloud.value === source);

export const keyOwner = (source: string) =>
  source === "managed" ? "EnvSync looks after it" : `Yours, in ${cloudOf(source)?.label ?? source}`;

const list = (words: string[]) => `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;

export function signInHint(source: string) {
  if (source === "gcp-kms") return "The whole JSON file of a service account that may only use this key.";
  return `An account that may only use this key. Paste it as JSON, with ${list(cloudOf(source)?.signIn ?? [])}.`;
}

const camel = (name: string) => name.replace(/_(\w)/g, (_, letter: string) => letter.toUpperCase());

/** The API stores a sign-in without reading it, so a wrong shape would only show at the check. */
export function signInProblem(source: string, text: string) {
  const needed = cloudOf(source)?.signIn ?? [];
  if (!text.trim()) return "EnvSync needs a way to reach the key.";
  try {
    const value = JSON.parse(text) as Record<string, unknown> | null;
    const missing = needed.filter((name) => !(value?.[name] || value?.[camel(name)]));
    return missing.length ? `Add ${missing.length > 1 ? list(missing) : missing[0]} to it.` : null;
  } catch {
    return `Paste it as JSON, with ${list(needed)}.`;
  }
}

/** A key goes from pointed at, to checked, to in use. */
export type KeyStage = "pointed" | "checked" | "in-use" | "broken";

type Config = { source: string; status: string; checkedAt: string | null };

export function stageOf({ source, status, checkedAt }: Config, lastEdit: string | null): KeyStage {
  if (source === "managed") return "in-use";
  if (status === "pending") {
    // Pointing at another key keeps the time of the last check, which was of the key before it.
    return checkedAt && (!lastEdit || checkedAt > lastEdit) ? "checked" : "pointed";
  }
  return status === "unavailable" || status === "disabled" ? "broken" : "in-use";
}

export type FieldChange = { field?: string; before?: string | null; after?: string | null; rollback?: boolean };

/** One line of the history, from the fields an edit touched. */
export function describeEdit(changes: FieldChange[]) {
  if (changes.some((change) => change.rollback)) return "Went back to an earlier key setup";
  const source = changes.find((change) => change.field === "source");
  if (source?.after === "managed") return "Stopped setting up a new key";
  if (source || changes.some((change) => change.field === "key_ref")) return "Pointed EnvSync at a new key";
  return "Edited the key's settings";
}

export const sourceBefore = (changes: FieldChange[], now: string) =>
  changes.find((change) => change.field === "source")?.before ?? now;
