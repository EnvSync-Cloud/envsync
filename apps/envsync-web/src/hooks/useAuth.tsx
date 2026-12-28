import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { apiRequest, isPublicAuthPath, isReloginError, redirectToLogin, sdk } from "@/api";
import { clearLastProjectId } from "@/lib/shell-context";
import { identifyUser } from "@/telemetry";
import { normalizeAuthSession, type EntitledAuthSession } from "@/types/auth-session";

export const useAuth = () => {
  const [user, setUser] = useState<EntitledAuthSession | undefined>(undefined);
  const [isLoading, setIsLoading] = useState(true);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [isSwitchingOrg, setIsSwitchingOrg] = useState(false);
  const [isCreatingOrganization, setIsCreatingOrganization] = useState(false);
  const queryClient = useQueryClient();
  const seenIdentity = useRef<string | null>(null);
  const fetchGeneration = useRef(0);

  const syncIdentity = useCallback((userData: EntitledAuthSession) => {
    identifyUser(userData.user.id, {
      email: userData.user.email,
      name: userData.user.full_name,
      org: userData.org.name || "",
      orgId: userData.org.id,
      roleName: userData.role.name,
    });
  }, []);

  const fetchUser = useCallback(async () => {
    const generation = ++fetchGeneration.current;
    try {
      const userData = normalizeAuthSession(await sdk.authentication.whoami());
      if (generation !== fetchGeneration.current) return;
      const nextIdentity = userData.user.id;
      if (seenIdentity.current && seenIdentity.current !== nextIdentity) {
        queryClient.removeQueries({ queryKey: ["project-environments"] });
      }
      seenIdentity.current = nextIdentity;
      setUser(userData);
      setIsAuthenticated(true);
      syncIdentity(userData);
    } catch (error) {
      if (generation !== fetchGeneration.current) return;
      if (seenIdentity.current) {
        queryClient.removeQueries({ queryKey: ["project-environments"] });
      }
      seenIdentity.current = null;
      setIsAuthenticated(false);
      setUser(undefined);
      const onPublicAuth = typeof window !== "undefined" && isPublicAuthPath(window.location.pathname);
      if (isReloginError(error)) {
        setAuthError(null);
        if (!onPublicAuth) {
          console.error("Failed to fetch user:", error);
          await redirectToLogin(error);
        }
        return;
      }
      console.error("Failed to fetch user:", error);
      setAuthError("Could not load your session. Check the API is running and try again.");
    } finally {
      if (generation === fetchGeneration.current) {
        setIsLoading(false);
      }
    }
  }, [queryClient, syncIdentity]);

  const reloadSession = useCallback(async () => {
    await fetchUser();
  }, [fetchUser]);

  useEffect(() => {
    setAuthError(null);
    void fetchUser();
  }, [fetchUser]);

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible" && isAuthenticated) {
        void fetchUser();
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => document.removeEventListener("visibilitychange", handleVisibilityChange);
  }, [fetchUser, isAuthenticated]);

  const switchOrg = useCallback(async (orgId: string) => {
    if (!user || user.org.id === orgId) return;

    setIsSwitchingOrg(true);
    setAuthError(null);

    try {
      const switchedSession = normalizeAuthSession(
        await apiRequest<EntitledAuthSession>("/api/auth/switch-org", {
          method: "POST",
          body: JSON.stringify({ org_id: orgId }),
        }),
      );
      setUser(switchedSession);
      setIsAuthenticated(true);
      syncIdentity(switchedSession);
      clearLastProjectId(user.org.id);
      queryClient.clear();
      window.location.assign("/");
    } catch (error) {
      console.error("Failed to switch organization:", error);
      if (isReloginError(error)) {
        await redirectToLogin(error);
        return;
      }
      const message = error instanceof Error ? error.message : "Failed to switch organization.";
      setAuthError(message);
      throw error instanceof Error ? error : new Error(message);
    } finally {
      setIsSwitchingOrg(false);
    }
  }, [queryClient, syncIdentity, user]);

  const createOrganization = useCallback(async (name: string) => {
    const trimmedName = name.trim();
    if (!trimmedName) {
      throw new Error("Organization name is required.");
    }

    setIsCreatingOrganization(true);
    setAuthError(null);

    try {
      const createdSession = normalizeAuthSession(
        await apiRequest<EntitledAuthSession>("/api/auth/create-organization", {
          method: "POST",
          body: JSON.stringify({ name: trimmedName }),
        }),
      );
      setUser(createdSession);
      setIsAuthenticated(true);
      syncIdentity(createdSession);
      clearLastProjectId();
      queryClient.clear();
      window.location.assign("/");
    } catch (error) {
      console.error("Failed to create organization:", error);
      if (isReloginError(error)) {
        await redirectToLogin(error);
        return;
      }
      const message = error instanceof Error ? error.message : "Failed to create organization.";
      setAuthError(message);
      throw error instanceof Error ? error : new Error(message);
    } finally {
      setIsCreatingOrganization(false);
    }
  }, [queryClient, syncIdentity]);

  return {
    user: user ?? null,
    isLoading,
    isAuthenticated,
    api: sdk,
    token: null,
    authError,
    switchOrg,
    isSwitchingOrg,
    createOrganization,
    isCreatingOrganization,
    reloadSession,
  };
};
