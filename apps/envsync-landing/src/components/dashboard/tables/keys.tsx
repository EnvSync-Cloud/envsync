import { useState } from "react";

import { Grid } from "@/components/dashboard/grid";
import { EnvMark } from "@/components/dashboard/icons";
import { Pick, Search } from "@/components/dashboard/parts/controls";
import { Tools } from "@/components/dashboard/parts/layout";
import { Peek } from "@/components/dashboard/parts/peek";
import { Person } from "@/components/dashboard/parts/people";
import { ACTIONS, Code, FirstOnly, More, Soft } from "@/components/dashboard/tables/cells";
import { SECRETS, VARIABLES } from "@/content/dashboard";

export function Keys({ of }: { of: "secrets" | "variables" }) {
  const [query, setQuery] = useState("");
  const keys = of === "secrets" ? SECRETS : VARIABLES;
  const found = keys.filter(({ key }) => key.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <>
      <Tools>
        <FirstOnly
          label="View"
          items={[
            { id: "one", name: "One environment", icon: "list" },
            { id: "compare", name: "Compare", icon: "missing" },
          ]}
        />
        <Pick label="Environment, Development">
          <EnvMark env="Development" />
          <span className="truncate">Development</span>
        </Pick>
        <Search label={`Search ${of}`} value={query} onChange={setQuery} />
      </Tools>
      <Grid
        picks
        label={`${of} in Development`}
        track="minmax(180px,1.3fr) minmax(140px,1.2fr) minmax(110px,0.7fr) 100px 34px"
        columns={[
          { name: "Key", phone: "title" },
          { name: "Value", phone: "meta" },
          { name: "Changed by", phone: "hide" },
          { name: "Changed", phone: "hide" },
          ACTIONS,
        ]}
        rows={found.map(({ key, value, who, when }) => ({
          id: key,
          cells: [
            <Code key="key">{key}</Code>,
            value === undefined ? <Peek key="value" of={key} /> : <Code key="value">{value}</Code>,
            <Person key="who" name={who} />,
            <Soft key="when">{when}</Soft>,
            <More key="more" of={key} faint />,
          ],
        }))}
      />
      {found.length === 0 && (
        <p role="status" className="px-5 py-12 text-center text-dash-soft">
          Nothing matches “{query}”.
        </p>
      )}
    </>
  );
}
