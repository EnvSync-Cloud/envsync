import { useState } from "react";

import { ServiceMark } from "@/components/brand/service-mark";
import { Icon } from "@/components/ui/icon";
import { Pick, Segments } from "@/components/ui/pick";
import type { Auth, Preset } from "@/data/connectors.functions";

const WORDS: Record<Auth, string> = {
  key: "with a key",
  signin: "you sign in",
  app: "needs your own app",
  none: "open to all",
};
export const kindName = (kind: "api" | "mcp") => (kind === "mcp" ? "MCP" : "API");

type Props = { presets: Preset[]; onPick: (preset: Preset | "own") => void };

export function ConnectorPicker({ presets, onPick }: Props) {
  const [text, setText] = useState("");
  const [kind, setKind] = useState("all");
  const [category, setCategory] = useState("all");
  const words = text.trim().toLowerCase();
  const found = presets.filter(
    (one) =>
      (kind === "all" || one.kind === kind) &&
      (category === "all" || one.category === category) &&
      `${one.name} ${one.category} ${one.host}`.toLowerCase().includes(words),
  );
  const categories = [...new Set(presets.map((one) => one.category))];
  return (
    <>
      <label className="search">
        <Icon name="Search" />
        <input
          type="search"
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={`Search ${presets.length} connectors`}
          aria-label="Search connectors"
          data-autofocus
        />
      </label>
      <div className="picker-top">
        <Segments
          label="Kind"
          value={kind}
          onPick={setKind}
          options={[
            { value: "all", label: "All" },
            { value: "api", label: "API" },
            { value: "mcp", label: "MCP" },
          ]}
        />
        <Pick
          label="Category"
          value={category}
          onPick={setCategory}
          options={[
            { value: "all", label: "Every category" },
            ...categories.map((name) => ({ value: name, label: name })),
          ]}
        />
      </div>
      <div className="picker" tabIndex={-1}>
        {found.map((one) => (
          <button
            type="button"
            key={one.id}
            aria-label={`${one.name}, ${kindName(one.kind)}`}
            onClick={() => onPick(one)}
          >
            <ServiceMark name={one.name} brand={one.brand} />
            <span className="two">
              <span>
                {one.name} <small className="tag">{kindName(one.kind)}</small>
              </span>
              <small>
                {one.category}, {WORDS[one.auth]}
              </small>
            </span>
          </button>
        ))}
        <button type="button" data-own aria-label="Your own connector" onClick={() => onPick("own")}>
          <span className="service-mark">
            <Icon name="Plus" />
          </span>
          <span className="two">
            <span>{found.length ? "Your own" : "Not here? Add your own"}</span>
            <small>Any API or remote MCP server</small>
          </span>
        </button>
      </div>
    </>
  );
}
