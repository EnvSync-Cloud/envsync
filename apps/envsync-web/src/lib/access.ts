import type { Shell } from "@/data/session.functions";

/** What the signed-in person may do. The API checks again, so this only decides what to show. */
export function accessOf({ permissions, role, features, limits }: Shell) {
  const admin = permissions.is_admin || permissions.is_master;
  const has = (feature: string) => features.includes(feature);
  const planned = (limit: string) => limits[limit] !== false;
  const edit = admin || permissions.can_edit;
  return {
    admin,
    edit,
    view: admin || permissions.can_view,
    requests: edit && planned("change_requests"),
    recovery: planned("point_in_time"),
    certificates: planned("certificates"),
    audit: admin || role.audit || permissions.can_view_audit_logs,
    // An admin without it is refused too.
    keys: permissions.can_manage_api_keys,
    webhooks: admin || permissions.can_manage_webhooks,
    roles: admin || permissions.can_manage_roles,
    people: admin || permissions.can_manage_users || permissions.can_manage_invites,
    billing: admin || role.billing,
    projects: admin || permissions.can_manage_apps,
    has,
    planned,
  };
}

export type Access = ReturnType<typeof accessOf>;
