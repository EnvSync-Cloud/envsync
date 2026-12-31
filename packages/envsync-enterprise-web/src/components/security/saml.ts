export const samlProviders = [
  { value: "okta", label: "Okta" },
  { value: "google-workspace", label: "Google Workspace" },
  { value: "azure-ad", label: "Microsoft Entra ID" },
  { value: "onelogin", label: "OneLogin" },
  { value: "ping-identity", label: "Ping Identity" },
  { value: "duo", label: "Duo" },
  { value: "rippling", label: "Rippling" },
  { value: "oracle", label: "Oracle" },
];

export const samlLabel = (type: string) =>
  samlProviders.find((provider) => provider.value === type)?.label ?? type;

const decode = (text: string) =>
  text
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");

/** The addresses the API publishes, which can differ from the ones the dashboard calls it by. */
export function readOwnMetadata(xml: string) {
  const name = xml.match(/\bentityID="([^"]+)"/)?.[1];
  const address = xml.match(/<(?:\w+:)?AssertionConsumerService\b[^>]*\bLocation="([^"]+)"/)?.[1];
  return name && address ? { name: decode(name), address: decode(address) } : null;
}

/** The API answers a file it can't read with a general error, so the form looks first. */
export function metadataProblem(xml: string) {
  if (!/^\s*</.test(xml)) return "Paste the whole file. It starts with <";
  if (!/\bentityID\s*=/.test(xml)) return "Their name is missing from this file. Look for entityID in it.";
  if (!/<(\w+:)?SingleSignOnService\b/.test(xml)) return "Their sign-in page is missing from this file.";
  if (!/<(\w+:)?X509Certificate\b/.test(xml)) return "The certificate is missing from this file.";
  return null;
}

type State = { id: string; on: boolean; isDefault: boolean };

/** With two providers on, the sign-in page only knows which one to use when one is the default. */
export function lacksDefault(providers: readonly State[], change: Partial<State> & { gone?: boolean }) {
  const known = providers.some((provider) => provider.id === change.id);
  const others = providers.map((provider) => {
    if (provider.id === change.id) return { ...provider, ...change };
    return change.isDefault ? { ...provider, isDefault: false } : provider;
  });
  const after = known ? others : [...others, { on: true, isDefault: false, ...change }];
  const on = after.filter((provider) => provider.on && !("gone" in provider && provider.gone));
  return on.length > 1 && !on.some((provider) => provider.isDefault);
}

/** Only a web address may be opened, whatever an admin saved for the provider. */
export function webAddress(address: string) {
  return URL.canParse(address) && /^https?:$/.test(new URL(address).protocol) ? address : null;
}
