import { useLocation, useRouterState } from "@tanstack/react-router";
import { useEffect, useRef } from "react";

import type { Shell } from "@/data/session.functions";

import type { PublicConfig } from "./config";

/** The recorder and exporters are large, so they load after the page is usable. */
const load = () => import("./index");

export function Telemetry({ config }: { config: PublicConfig }) {
  const path = useLocation({ select: (location) => location.pathname });
  const shell = useRouterState({
    select: (state) =>
      state.matches.find((match) => match.routeId === "/_app")?.loaderData as Shell | undefined,
  });
  const last = useRef<string>(undefined);
  useEffect(() => {
    void load().then(({ initTelemetry }) => initTelemetry(config));
  }, [config]);
  useEffect(() => {
    const from = last.current;
    last.current = path;
    if (from !== path) void load().then(({ trackPage }) => trackPage(path, from));
  }, [path]);
  const userId = shell?.me.id;
  const orgId = shell?.org.id;
  useEffect(() => {
    if (!shell) return;
    const { me, org, role } = shell;
    void load().then(({ identifyUser }) =>
      identifyUser({
        userId: me.id,
        name: me.name,
        email: me.email,
        orgId: org.id,
        org: org.name,
        roleName: role.name,
      }),
    );
    // The same person in the same organization is worth reporting once.
  }, [userId, orgId]);
  return null;
}
