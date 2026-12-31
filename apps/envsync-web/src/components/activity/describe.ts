import type { IconName } from "@/components/ui/icon";

export type Category = "create" | "update" | "delete" | "view" | "auth" | "cli";
export const CATEGORY_ICONS: Record<Category, IconName> = {
  create: "Plus",
  update: "Edit",
  delete: "Trash",
  view: "Show",
  auth: "Device",
  cli: "CLI",
};

/** Actions whose name says too little, or says it in the API's own words. */
const PHRASES: Record<string, string> = {
  app_access_granted: "Granted project access",
  app_access_revoked: "Revoked project access",
  permission_granted: "Granted environment access",
  permission_revoked: "Revoked environment access",
  service_token_deleted: "Revoked service token",
  cert_ca_initialized: "Initialized organization CA",
  cert_csr_signed: "Signed certificate request",
  cert_leaf_issued: "Issued certificate",
  cert_member_issued: "Issued member certificate",
  cert_bundle_retrieved: "Downloaded certificate bundle",
  cert_expiring: "Certificate expires soon",
  cert_expired: "Certificate expired",
  cli_command_executed: "Executed CLI command",
  get_audit_logs: "Viewed the activity log",
  org_secret_created: "Created organization secret",
  org_secret_updated: "Updated organization secret",
  password_set: "Set a password",
  password_update_requested: "Requested a new password",
  passkey_registered: "Added a passkey",
  passkey_renamed: "Renamed a passkey",
  passkey_deleted: "Removed a passkey",
  mfa_enrollment_started: "Started setting up two-step sign-in",
  mfa_enabled: "Turned on two-step sign-in",
  mfa_disabled: "Turned off two-step sign-in",
  saml_sso_start: "Started single sign-on",
  saml_sso_success: "Signed in with single sign-on",
  saml_sso_failure: "Single sign-on failed",
  session_device_approved: "Approved a device",
  session_device_revoked: "Signed out a device",
};

/** The last word of an action, in plain words. */
const VERBS: Record<string, [word: string, category: Category]> = {
  created: ["Created", "create"],
  added: ["Added", "create"],
  assigned: ["Assigned", "create"],
  generated: ["Generated", "create"],
  imported: ["Imported", "create"],
  issued: ["Issued", "create"],
  granted: ["Granted", "create"],
  registered: ["Registered", "create"],
  initialized: ["Initialized", "create"],
  deleted: ["Deleted", "delete"],
  removed: ["Removed", "delete"],
  revoked: ["Revoked", "delete"],
  unassigned: ["Unassigned", "delete"],
  viewed: ["Viewed", "view"],
  retrieved: ["Viewed", "view"],
  verified: ["Verified", "view"],
  exported: ["Exported", "view"],
  updated: ["Updated", "update"],
  changed: ["Changed", "update"],
  edited: ["Edited", "update"],
  rotated: ["Rotated", "update"],
  regenerated: ["Regenerated", "update"],
  toggled: ["Changed", "update"],
  signed: ["Signed", "update"],
  extended: ["Extended", "update"],
  accepted: ["Accepted", "update"],
  approved: ["Approved", "update"],
  rejected: ["Rejected", "delete"],
  cancelled: ["Cancelled", "delete"],
  applied: ["Applied", "update"],
  started: ["Started", "update"],
  completed: ["Completed", "update"],
  failed: ["Failed", "update"],
  triggered: ["Triggered", "update"],
  tested: ["Tested", "update"],
  requested: ["Requested", "update"],
  used: ["Used", "view"],
};

/** What the API calls things, and what the dashboard calls them. The longer names come first. */
const THINGS: [RegExp, string][] = [
  [/^env(s?) variable\b/, "variable$1"],
  [/^env type/, "environment type"],
  [/^env(s?)\b/, "variable$1"],
  [/^secret variable\b/, "secret"],
  [/^app(s?)\b/, "application$1"],
  [/^apikey/, "API key"],
  [/^cert(s?)\b/, "certificate$1"],
  [/^user invite/, "user invitation"],
  [/^org\b/, "organization"],
  [/\bpit\b/, "snapshot"],
  [/\btimestamp\b/, "at a moment"],
  [/\bai\b/, "AI"],
  [/\bgpg\b/, "GPG"],
  [/\bkms\b/, "KMS"],
  [/\boidc\b/, "OIDC"],
  [/\bsaml\b/, "SAML"],
];

const thingOf = (words: string[]) =>
  THINGS.reduce((text, [from, to]) => text.replace(from, to), words.join(" "));

const plain = (action: string) => action.replace(/^enterprise_/, "");

export function phraseOf(action: string) {
  const name = plain(action);
  if (PHRASES[name]) return PHRASES[name];
  const rollback = /^(.+)_rollback_(pit|timestamp)$/.exec(name);
  if (rollback) {
    const to = rollback[2] === "pit" ? "to a snapshot" : "to an earlier moment";
    return `Rolled back ${thingOf(rollback[1]!.split("_"))} ${to}`;
  }
  const words = name.split(/[._]/);
  const verb = VERBS[words.at(-1)!]?.[0];
  if (!verb) {
    const text = thingOf(words);
    return text.charAt(0).toUpperCase() + text.slice(1);
  }
  const things = words.slice(0, -1);
  const batch = things.indexOf("batch");
  if (batch > 0) return `${verb} multiple ${thingOf(things.slice(0, batch))}`;
  return `${verb} ${thingOf(things)}`;
}

export function categoryOf(action: string): Category {
  const name = plain(action);
  if (name.startsWith("cli_")) return "cli";
  if (/^(passkey|password|mfa|session_device|saml_sso)_/.test(name)) return "auth";
  if (name.startsWith("get_") || name === "cert_expiring" || name === "cert_expired") return "view";
  return VERBS[name.split(/[._]/).at(-1)!]?.[1] ?? "update";
}

/** What an entry is about. Names of places and people are filled in where they are known. */
export type Subject = {
  what?: string;
  projectId?: string;
  envId?: string;
  toEnvId?: string;
  /** Who or which team was given or lost something. */
  personId?: string;
  teamId?: string;
  relation?: string;
};

type Details = Record<string, unknown>;
const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : undefined);

const NAMED = ["key", "variable_key", "name", "command", "email", "host", "label", "common_name"];
const ID = /[0-9a-f]{8}-[0-9a-f]{4}-/i;
/** Some entries hold the name of the thing only in the API's sentence about it. */
function nameIn(message: string) {
  const found =
    /^[^:]+: (.+?)\.?$/.exec(message)?.[1] ??
    /^(?:App|Environment type|Webhook|Team|Role) (.+) (?:created|updated|deleted)\.$/.exec(message)?.[1];
  return found && !ID.test(found) ? found : undefined;
}

export function subjectOf(details: Details, message: string): Subject {
  const keys = Array.isArray(details.keys) ? details.keys.filter((key) => typeof key === "string") : [];
  const named = NAMED.map((name) => text(details[name])).find(Boolean);
  const isTeam = details.subject_type === "team";
  const who = text(details.subject_id);
  return {
    what: named ?? (keys.length ? keys.join(", ") : nameIn(message)),
    projectId: text(details.app_id),
    envId: text(details.env_type_id) ?? text(details.source_env_type_id),
    toEnvId: text(details.target_env_type_id),
    personId: isTeam ? undefined : (who ?? text(details.target_user_id)),
    teamId: isTeam ? who : text(details.team_id),
    relation: text(details.relation),
  };
}

type Named = { id: string; name: string };
type Known = { projects: (Named & { environments: Named[] })[]; people: Named[] };

/** The few words after the action, such as "DATABASE_URL in Development". */
export function detailsOf(subject: Subject, { projects, people }: Known) {
  const environments = projects.flatMap((project) => project.environments);
  const env = environments.find((one) => one.id === subject.envId)?.name;
  const toEnv = environments.find((one) => one.id === subject.toEnvId)?.name;
  const person =
    subject.personId && (people.find((one) => one.id === subject.personId)?.name ?? "Someone who left");
  const what = subject.what ?? person ?? (subject.relation && subject.teamId && "A team");
  return [
    what,
    subject.relation && `as ${subject.relation}`,
    env && what !== env && `in ${env}`,
    toEnv && `to ${toEnv}`,
  ]
    .filter(Boolean)
    .join(" ");
}

export const projectOf = ({ projectId, envId }: Subject, projects: Known["projects"]) =>
  projects.find((one) => one.id === projectId || one.environments.some((env) => env.id === envId))?.name ??
  projectId;
