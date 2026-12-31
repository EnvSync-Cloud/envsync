import "@tanstack/react-start/server-only";
import { api } from "@shell/server/api.server";

import type { Rotation } from "../components/rotation/rotations";
import { ifAllowed } from "./allowed.server";

export async function readRotations(projectId?: string): Promise<Rotation[]> {
  const policies = await ifAllowed(api.rotation.getRotationPolicies(projectId), []);
  return policies.map((policy) => ({
    id: policy.id,
    projectId: policy.app_id,
    env: policy.env_type_id,
    key: policy.variable_key,
    engine: policy.engine_type,
    schedule: policy.schedule_cron,
    overlap: policy.dual_window_minutes,
    on: policy.enabled,
    lastAt: policy.last_rotated_at,
    nextAt: policy.next_rotation_at,
  }));
}
