import { useState } from "react";

import { Grid } from "@/components/dashboard/grid";
import { useDashboard } from "@/components/dashboard/dashboard-context";
import { Badge } from "@/components/dashboard/parts/badges";
import { Btn } from "@/components/dashboard/parts/buttons";
import { Segments } from "@/components/dashboard/parts/controls";
import { Tools } from "@/components/dashboard/parts/layout";
import { Person } from "@/components/dashboard/parts/people";
import { CUT } from "@/components/dashboard/parts/styles";
import { ACTIONS, Env, More, Soft, Two } from "@/components/dashboard/tables/cells";
import { PEOPLE } from "@/content/dashboard";

const LOGINS = [
  { id: "ravi", person: PEOPLE.ravi, given: "16 min ago", left: "44 min left" },
  { id: "agent", agent: "claude-on-ravis-laptop", given: "39 min ago", left: "21 min left" },
  { id: "tomas", person: PEOPLE.tomas, given: "Yesterday" },
];

export function Passwords() {
  const { later, toast } = useDashboard();
  const [tab, setTab] = useState("databases");
  const [ended, setEnded] = useState<string[]>([]);
  const active = LOGINS.filter(({ id, left }) => left && !ended.includes(id)).length;
  return (
    <>
      <Tools>
        <Segments
          label="Show"
          value={tab}
          onChange={setTab}
          items={[
            { id: "databases", name: "Databases" },
            { id: "logins", name: "Handed out", count: active },
          ]}
        />
      </Tools>
      {tab === "databases" ? (
        <Grid
          label="Databases"
          track="minmax(200px,1.5fr) minmax(130px,0.7fr) 100px 80px 130px 34px"
          columns={[
            { name: "Database", phone: "title" },
            { name: "Environment", phone: "meta" },
            { name: "Lasts", phone: "hide" },
            { name: "In use", phone: "hide" },
            { name: "Status", phone: "side", end: true, unseen: true },
            ACTIONS,
          ]}
          rows={[
            {
              id: "shop",
              cells: [
                <Two
                  key="name"
                  title="Shop database, read only"
                  small="PostgreSQL, db.kettle.internal:5432/shop"
                />,
                <Env key="env" name="Staging" />,
                <Soft key="lasts">60 minutes</Soft>,
                <Soft key="use">{active}</Soft>,
                <Btn key="get" onClick={later}>
                  Get a password
                </Btn>,
                <More key="more" of="Shop database, read only" />,
              ],
            },
          ]}
        />
      ) : (
        <Grid
          label="Handed out"
          track="minmax(160px,1.1fr) minmax(150px,1.1fr) 110px 120px 70px"
          columns={[
            { name: "For", phone: "title" },
            { name: "Database", phone: "meta" },
            { name: "Given", phone: "hide" },
            { name: "Status", phone: "side" },
            ACTIONS,
          ]}
          rows={LOGINS.map(({ id, person, agent, given, left }) => {
            const on = left && !ended.includes(id);
            return {
              id,
              cells: [
                person ? <Person key="for" name={person} /> : <span className={CUT}>{agent}</span>,
                <Soft key="database">Shop database, read only</Soft>,
                <Soft key="given">{given}</Soft>,
                <Badge key="left" tone={on ? "good" : "plain"}>
                  {on ? left : left ? "Ended" : "Ran out"}
                </Badge>,
                on && (
                  <Btn
                    key="end"
                    look="ghost"
                    onClick={() => {
                      setEnded([...ended, id]);
                      toast({
                        title: "Login ended",
                        text: "The database dropped it.",
                        done: true,
                      });
                    }}
                  >
                    End
                  </Btn>
                ),
              ],
            };
          })}
        />
      )}
    </>
  );
}
