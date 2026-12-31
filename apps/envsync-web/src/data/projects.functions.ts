import type { UserResponse } from "@envsync-cloud/envsync-ts-sdk";
import { createServerFn } from "@tanstack/react-start";

import type { IconName } from "@/components/ui/icon";
import { rethrowDpopChallenge } from "@/lib/app-error";
import { count, DAY, timeLeft } from "@/lib/format";
import { projectPath } from "@/lib/nav";
import { api } from "@/server/api.server";
import { everyPage } from "@/server/people.server";
import { eachOf, lastChange, type LastChange, readKeys } from "@/server/keys.server";
import { remembered } from "@/server/remembered.server";
import { sessionId } from "@/server/session.server";

import type { Environment, Project } from "./session.functions";

export type Colleague = { id: string; name: string; email: string; picture: string | null };

export const loadPeople = createServerFn().handler(async (): Promise<Colleague[]> => {
  const users = await everyPage<UserResponse>("/api/user");
  return users.map((user) => ({
    id: user.id,
    name: user.full_name,
    email: user.email,
    picture: user.profile_picture_url,
  }));
});

type ProjectBrief = Pick<Project, "id" | "name" | "secrets"> & {
  environments: Pick<Environment, "id" | "name" | "isProtected">[];
};
export const briefOf = ({ id, name, secrets, environments }: Project): ProjectBrief => ({
  id,
  name,
  secrets,
  environments: environments.map((env) => ({
    id: env.id,
    name: env.name,
    isProtected: env.isProtected,
  })),
});

/** The newest save of each project, by project id. */
export const loadLastChanges = createServerFn({ method: "POST" })
  .validator((projects: ProjectBrief[]) => projects)
  .handler(async ({ data: projects }) => {
    const session = sessionId() ?? "";
    const changes = await eachOf(projects, ({ id, environments, secrets }) =>
      remembered(session, `last-change/${id}`, () => lastChange(id, environments, secrets)),
    );
    return Object.fromEntries(projects.map(({ id }, index) => [id, changes[index] ?? null])) as Record<
      string,
      LastChange | null
    >;
  });

export type Reminder = {
  id: string;
  icon: IconName;
  text: string;
  where: string;
  to: string;
  search?: Record<string, string>;
};

const soon = (at: string | null | undefined, days: number) => {
  const left = at ? new Date(at).getTime() - Date.now() : -1;
  return left > 0 && left < days * DAY;
};

async function expiringTokens(projects: ProjectBrief[]): Promise<Reminder[]> {
  const tokens = await api.serviceTokens.getAllServiceTokens();
  return tokens
    .filter((token) => soon(token.expires_at, 14))
    .flatMap((token) => {
      const project = projects.find((one) => one.id === token.app_id);
      if (!project) return [];
      const text = `The token ${token.name} expires ${timeLeft(token.expires_at)}`;
      return [
        { id: token.id, icon: "Key" as const, text, where: project.name, to: projectPath(project.id, "settings") },
      ];
    });
}

async function expiringCertificates(): Promise<Reminder[]> {
  const certificates = await api.certificates.listCertificates();
  return certificates
    .filter(({ status, metadata, not_after }) => {
      const renews = (metadata as { auto_renew?: boolean } | null)?.auto_renew;
      return status === "active" && !renews && soon(not_after, 30);
    })
    .map((certificate) => ({
      id: certificate.id,
      icon: "Certificate",
      text: `The certificate for ${certificate.subject_cn} expires ${timeLeft(certificate.not_after!)}`,
      where: "Certificates",
      to: "/settings/certificates",
    }));
}

/**
 * Listing secrets makes the API decrypt every one of them, and the key service only takes so many
 * a second. So the projects page looks through a few projects, not through the whole organization.
 */
const GAP_PROJECTS = 6;
const canHaveGaps = ({ secrets, environments }: ProjectBrief) =>
  secrets && environments.length > 1 && environments.some((env) => env.isProtected);

/** Secrets that some environment has and a protected one doesn't. */
async function secretGaps(project: ProjectBrief): Promise<Reminder[]> {
  const sets = await Promise.all(
    project.environments.map(async (env) => {
      const keys = await readKeys(project.id, env.id, "secrets");
      return { env, keys: new Set(keys.map(({ key }) => key)) };
    }),
  );
  const all = new Set(sets.flatMap(({ keys }) => [...keys]));
  for (const { env, keys } of sets) {
    const missing = [...all].filter((key) => !keys.has(key)).length;
    if (!env.isProtected || !missing) continue;
    return [
      {
        id: `gap-${project.id}`,
        icon: "Compare",
        text: `${count(missing, "secret")} ${missing === 1 ? "isn't" : "aren't"} in ${env.name} yet`,
        where: project.name,
        to: projectPath(project.id, "secrets"),
        search: { view: "compare" },
      },
    ];
  }
  return [];
}

type RemindersFor = { projects: ProjectBrief[]; tokens: boolean; certificates: boolean };

export const loadReminders = createServerFn({ method: "POST" })
  .validator((data: RemindersFor) => data)
  .handler(async ({ data }) => {
    const none = (error?: unknown): Reminder[] => {
      rethrowDpopChallenge(error);
      return [];
    };
    const [tokens, certificates, gaps] = await Promise.all([
      data.tokens ? expiringTokens(data.projects).catch(none) : none(),
      data.certificates ? expiringCertificates().catch(none) : none(),
      // Someone may be kept out of one environment, which says nothing about its keys.
      eachOf(
        data.projects.filter(canHaveGaps).slice(0, GAP_PROJECTS),
        (project) => secretGaps(project).catch(none),
        2,
      ),
    ]);
    return [...tokens, ...certificates, ...gaps.flat()].slice(0, 4);
  });

type EnvironmentForm = Pick<Environment, "name" | "color" | "isDefault" | "isProtected">;

const environmentBody = ({ name, color, isDefault, isProtected }: EnvironmentForm) => ({
  name: name.trim(),
  color,
  is_default: isDefault,
  is_protected: isProtected,
});

type ProjectForm = {
  name: string;
  description: string;
  secrets: boolean;
  publicKey: string;
  environments: EnvironmentForm[];
};

/** The project is made first, so an environment that fails is reported and not undone. */
export const createProject = createServerFn({ method: "POST" })
  .validator((form: ProjectForm) => form)
  .handler(async ({ data }) => {
    const { id } = await api.applications.createApp({
      name: data.name.trim(),
      description: data.description.trim(),
      enable_secrets: data.secrets,
      public_key: (data.secrets && data.publicKey.trim()) || undefined,
    });
    const failed: string[] = [];
    for (const environment of data.environments) {
      try {
        await api.environmentTypes.createEnvType({ ...environmentBody(environment), app_id: id });
      } catch (error) {
        rethrowDpopChallenge(error);
        console.error(error);
        failed.push(environment.name);
      }
    }
    return { id, failed };
  });

/** How many keys each environment has. Null where this person can't look. */
export const loadKeyCounts = createServerFn({ method: "POST" })
  .validator((project: ProjectBrief) => project)
  .handler(async ({ data: { id, secrets, environments } }) => {
    const size = (envId: string, kind: "secrets" | "variables") =>
      readKeys(id, envId, kind).then(
        (keys) => keys.length,
        (error: unknown) => {
          rethrowDpopChallenge(error);
          return null;
        },
      );
    const counts = await Promise.all(
      environments.map(async (env) => {
        const [variables, hidden] = await Promise.all([
          size(env.id, "variables"),
          secrets ? size(env.id, "secrets") : 0,
        ]);
        return [env.id, { variables, secrets: hidden }] as const;
      }),
    );
    return Object.fromEntries(counts);
  });

type SaveEnvironment = EnvironmentForm & {
  projectId: string;
  /** Missing for a new one. */
  id?: string;
  /** The environment that stops being the default. */
  before?: Environment;
};

export const saveEnvironment = createServerFn({ method: "POST" })
  .validator((form: SaveEnvironment) => form)
  .handler(async ({ data: { projectId, id, before, ...form } }) => {
    const body = environmentBody(form);
    if (id) await api.environmentTypes.updateEnvType(id, { id, ...body });
    else await api.environmentTypes.createEnvType({ ...body, app_id: projectId });
    // The API lets a project have two defaults, so the old one is turned off here.
    if (form.isDefault && before && before.id !== id) {
      await api.environmentTypes.updateEnvType(before.id, {
        id: before.id,
        ...environmentBody({ ...before, isDefault: false }),
      });
    }
  });

export const deleteEnvironment = createServerFn({ method: "POST" })
  .validator((data: { id: string; next?: Environment }) => data)
  .handler(async ({ data: { id, next } }) => {
    await api.environmentTypes.deleteEnvType(id);
    if (next) {
      await api.environmentTypes.updateEnvType(next.id, {
        id: next.id,
        ...environmentBody({ ...next, isDefault: true }),
      });
    }
  });
