import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { leaveForGood } from "@/components/settings/leave-for-good";
import { OrganizationDetails } from "@/components/settings/organization-details";
import { PictureButton } from "@/components/settings/picture-button";
import { useFeatureSwitches } from "@/components/settings/use-feature-switches";
import { Button, IconButton } from "@/components/ui/button";
import { Choice } from "@/components/ui/check";
import { useAsk } from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";
import { Page } from "@/components/ui/page";
import { QuickForm } from "@/components/ui/quick-form";
import { Column, Facts, Section } from "@/components/ui/states";
import {
  changeSlug,
  deleteOrganization,
  loadOrganization,
  removeLogo,
  setLogo,
} from "@/data/organization.functions";
import { accessOf } from "@/lib/access";
import { copy } from "@/lib/copy";
import { COMMAND_LINE_APPROVAL } from "@/lib/feature-switches";
import { count, formatDay, useHydrated } from "@/lib/format";
import { leave } from "@/lib/leave";
import { isReserved, joinAddress } from "@/lib/org-address";
import { planName } from "@/lib/plans";
import { useAct, useShell } from "@/lib/use-shell";

type Details = Awaited<ReturnType<typeof loadOrganization>>;

export const Route = createFileRoute("/_app/settings/organization")({
  staticData: { title: "Organization" },
  loader: async ({ parentMatchPromise }) => {
    const can = accessOf((await parentMatchPromise).loaderData!);
    return can.admin ? loadOrganization() : null;
  },
  component: function OrganizationPage() {
    const details = Route.useLoaderData();
    return details ? (
      <Organization {...details} />
    ) : (
      <Page title="Organization" allowed={false} needs="Organization settings are for Org Admins." />
    );
  },
});

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

function Organization({ email, website, createdAt, people, commandLineApproval }: Details) {
  const { org, plan, projects, organizations } = useShell();
  const act = useAct();
  const hydrated = useHydrated();
  const { flip, question: switching } = useFeatureSwitches();
  const [ask, deleting] = useAsk();
  const [renaming, setRenaming] = useState(false);

  const remove = () =>
    ask({
      title: `Delete ${org.name}?`,
      action: "Delete organization",
      typed: org.name,
      body: `This deletes ${count(projects.length, "project")} and removes ${count(people, "person", "people")}.`,
      run: async () =>
        (await act(async () => {
          await deleteOrganization({ data: org.name });
          await leaveForGood(organizations.length > 1);
        })) !== false,
    });

  return (
    <Page title="Organization">
      <Column>
        <Section title="Details">
          <OrganizationDetails saved={{ name: org.name, email, website }} />
        </Section>
        <Section title="Logo" note="A square picture works best. PNG, JPEG or WebP, under 2 MB.">
          <div className="card row-card">
            <span className="org-logo">
              {org.logo ? <img src={org.logo} alt={`Logo of ${org.name}`} /> : <Icon name="Overview" />}
            </span>
            <p>{org.logo ? "This is the organization's logo now." : "No logo yet."}</p>
            {org.logo && (
              <Button look="ghost" onClick={() => act(() => removeLogo(), { done: "Logo removed" })}>
                Remove logo
              </Button>
            )}
            <PictureButton
              label="Logo file"
              onPick={(form) => act(() => setLogo({ data: form }), { done: "Logo added" })}
            >
              {org.logo ? "Change logo" : "Add logo"}
            </PictureButton>
          </div>
        </Section>
        <Section title="Command line">
          <div className="lines">
            <div className="line-choice">
              <Choice
                as="switch"
                checked={commandLineApproval}
                onChange={(on) => flip(COMMAND_LINE_APPROVAL, on)}
                label="Command line approval"
                hint="Each new computer waits for a yes before its command line works. It is off until you turn it on."
              />
            </div>
          </div>
        </Section>
        <Section title="Reference">
          <div className="card">
            <Facts
              facts={[
                [
                  "Slug",
                  <>
                    <code>{org.slug}</code>
                    <IconButton icon="Copy" label="Copy the slug" onClick={() => copy(org.slug, "Slug")} />
                    <IconButton icon="Edit" label="Change the slug" onClick={() => setRenaming(true)} />
                  </>,
                ],
                ...(plan ? [["Plan", planName(plan)] as [string, string]] : []),
                ["Created", formatDay(createdAt, hydrated)],
              ]}
            />
          </div>
        </Section>
        <Section title="Delete the organization">
          <div className="card row-card">
            <p>Every project, secret and person goes with it. This cannot be undone.</p>
            <Button look="danger" onClick={remove}>
              Delete organization
            </Button>
          </div>
        </Section>
      </Column>
      {switching}
      {deleting}
      <QuickForm
        open={renaming}
        onClose={() => setRenaming(false)}
        title="Change the slug"
        note="Links to this organization that people saved stop working, and everyone types the new slug for single sign-on. Tell them before you change it."
        submit="Change"
        start={() => ({ slug: org.slug })}
        fields={[
          {
            id: "slug",
            label: "Slug",
            as: "code",
            check: ({ slug }) => {
              if (!SLUG.test(slug)) return "Use small letters, numbers and single dashes.";
              return isReserved(slug) && "EnvSync uses this one for a page. Pick another.";
            },
          },
        ]}
        onSave={async ({ slug }) =>
          // The API calls a slug taken even when this organization is the one that has it.
          slug === org.slug ||
          (await act(async () => {
            await changeSlug({ data: slug });
            await leave(joinAddress({ slug, path: "/settings/organization" }));
          })) !== false
        }
      />
    </Page>
  );
}
