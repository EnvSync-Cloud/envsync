import { Grid } from "@/components/dashboard/grid";
import { useDashboard } from "@/components/dashboard/dashboard-context";
import { Btn } from "@/components/dashboard/parts/buttons";
import { Pick } from "@/components/dashboard/parts/controls";
import { Tools } from "@/components/dashboard/parts/layout";
import { Person } from "@/components/dashboard/parts/people";
import { CUT } from "@/components/dashboard/parts/styles";
import { FirstOnly, Soft } from "@/components/dashboard/tables/cells";
import { PEOPLE } from "@/content/dashboard";

const GRANTS: { person?: string; team?: string; color?: string; access: string }[] = [
  { person: PEOPLE.meera, access: "Admin" },
  { person: PEOPLE.ravi, access: "Editor" },
  { team: "Checkout", color: "#06b6d4", access: "Editor" },
  { team: "Design", color: "#8b5cf6", access: "Viewer" },
];

export function Access() {
  const { later } = useDashboard();
  return (
    <>
      <Tools>
        <FirstOnly
          label="View"
          items={[
            { id: "grants", name: "Direct grants" },
            { id: "people", name: "Who can get in" },
          ]}
        />
        <span className="text-dash-soft">Access given here, to one person or a whole team.</span>
      </Tools>
      <Grid
        label="Direct grants"
        track="minmax(180px,1.4fr) 120px minmax(130px,0.8fr) 150px 90px"
        columns={[
          { name: "Who", phone: "title" },
          { name: "Type", phone: "meta", indent: 28 },
          { name: "Where", phone: "hide" },
          { name: "Access", phone: "side" },
          { name: "Actions", phone: "hide", end: true, unseen: true },
        ]}
        rows={GRANTS.map(({ person, team, color, access }) => {
          const name = person ?? team ?? "";
          return {
            id: name,
            cells: [
              person ? (
                <Person key="who" name={person} />
              ) : (
                <span key="who" className="inline-flex min-w-0 items-center gap-2">
                  <span
                    aria-hidden="true"
                    className="grid size-5.5 flex-none place-items-center rounded-mark text-[11px] font-medium"
                    style={{
                      background: `color-mix(in oklab, ${color} 24%, var(--color-dash-surface))`,
                    }}
                  >
                    {name[0]}
                  </span>
                  <span className={CUT}>{name}</span>
                </span>
              ),
              <span key="type" className={`text-dash-soft ${team ? "phone:pl-0.5" : ""}`}>
                {person ? "Person" : "Team"}
              </span>,
              <Soft key="where">Every environment</Soft>,
              <Pick key="access" label={`Access for ${name}, ${access}`} bare>
                <span>{access}</span>
              </Pick>,
              <Btn key="revoke" look="ghost" onClick={later}>
                Revoke
              </Btn>,
            ],
          };
        })}
      />
    </>
  );
}
