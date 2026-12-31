import { getRouteApi, isRedirect, useMatch, useParams, useRouter } from "@tanstack/react-router";

import { toast } from "@/components/ui/toast";

import { accessOf } from "./access";
import { AppError, messageOf } from "./app-error";
import { confirmIdentity } from "./signals";

const root = getRouteApi("__root__");
const app = getRouteApi("/_app");

/** Settings that came with the page. */
export const useConfig = () => root.useLoaderData().config;

/** What the visitor said about cookies. Undefined when the app itself didn't load. */
export const useConsent = () => (root.useLoaderData() as Partial<ReturnType<typeof root.useLoaderData>> | undefined)?.consent;

export const useShell = () => app.useLoaderData();
/** False on pages outside the dashboard, and when the dashboard itself didn't load. */
export const useHasShell = () => {
  const match = useMatch({ from: "/_app", shouldThrow: false });
  return !!match?.loaderData;
};
export const useAccess = () => accessOf(app.useLoaderData());

/** The project in the address, or null on a page outside any project. */
export function useProjectOrNull() {
  const { projectId } = useParams({ strict: false }) as { projectId?: string };
  return useShell().projects.find((project) => project.id === projectId) ?? null;
}

export function useProject() {
  const project = useProjectOrNull();
  if (!project) throw new Error("This page needs a project in its address");
  return project;
}

const LIMITS = {
  projects: ["max_projects", ["projects"]],
  people: ["max_members", ["members", "pending_invites"]],
  apiKeys: ["max_api_keys", ["api_keys"]],
  webhooks: ["max_webhooks", ["webhooks"]],
} as const;
export type PlanLimit = keyof typeof LIMITS;

/** How much of the plan is used. A limit of null has no end. */
export function usePlanLimit(of: PlanLimit) {
  const { limits, usage } = useShell();
  const [name, counts] = LIMITS[of];
  const max = typeof limits[name] === "number" ? limits[name] : null;
  const used = counts.reduce((sum, part) => sum + (usage[part] ?? 0), 0);
  return { used, max, full: max !== null && used >= max };
}

type Words = { failed?: string; done?: string; description?: string };

/**
 * Runs a change on the server, then loads the page's data again. Resolves to the answer, or to
 * false after telling the person what went wrong, which keeps a dialog open.
 */
export function useAct() {
  const router = useRouter();
  return async <T>(work: () => Promise<T>, words: Words = {}): Promise<T | false> => {
    try {
      const answer = await work();
      // Without `sync` this resolves before the data is here, and opening another page would drop it.
      await router.invalidate({ sync: true });
      if (words.done) toast.success(words.done, { description: words.description });
      return answer;
    } catch (error) {
      if (isRedirect(error)) {
        await router.navigate(error.options);
        return false;
      }
      if (error instanceof AppError && error.code === "STEP_UP_REQUIRED") {
        confirmIdentity.send();
        return false;
      }
      const reason = messageOf(error);
      if (words.failed) toast.error(words.failed, { description: reason });
      else toast.error(reason);
      return false;
    }
  };
}
