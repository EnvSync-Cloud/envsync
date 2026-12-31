import { createServerFn } from "@tanstack/react-start";

import { api } from "@/server/api.server";
import { readMembers } from "@/server/people.server";
import { storePicture } from "@/server/pictures.server";

type Metadata = { contact_email?: string | null; cli_devices_require_approval?: boolean };

export const loadOrganization = createServerFn().handler(async () => {
  const [org, people] = await Promise.all([api.organizations.getOrg(), readMembers()]);
  const metadata = org.metadata as Metadata | null;
  return {
    email: metadata?.contact_email ?? "",
    website: org.website ?? "",
    createdAt: org.created_at,
    people: people.length,
    commandLineApproval: metadata?.cli_devices_require_approval === true,
  };
});

type Details = { name: string; email: string; website: string };

export const saveOrganization = createServerFn({ method: "POST" })
  .validator((data: Details) => data)
  .handler(async ({ data: { name, email, website } }) => {
    await api.organizations.updateOrg({ name, contact_email: email || null, website: website || null });
  });

export const changeSlug = createServerFn({ method: "POST" })
  .validator((slug: string) => slug)
  .handler(async ({ data }) => {
    await api.organizations.updateOrg({ slug: data });
  });

export const setLogo = createServerFn({ method: "POST" })
  .validator((form: FormData) => form)
  .handler(async ({ data }) => {
    await api.organizations.updateOrg({ logo_url: await storePicture(data) });
  });

export const removeLogo = createServerFn({ method: "POST" }).handler(async () => {
  await api.organizations.updateOrg({ logo_url: null });
});

export const deleteOrganization = createServerFn({ method: "POST" })
  .validator((name: string) => name)
  .handler(async ({ data }) => {
    await api.organizations.deleteOrg({ confirm_name: data });
  });
