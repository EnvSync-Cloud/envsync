import { expect, test } from "bun:test";

import type { Preset } from "@/data/connectors.functions";

import { formOf, OWN, problemsOf, toConnector } from "./connector-form";

const preset = (change: Partial<Preset>): Preset => ({
  id: "github",
  name: "GitHub",
  brand: "github",
  kind: "api",
  category: "Developer tools",
  host: "api.github.com",
  address: "api.github.com",
  auth: "key",
  header: "Authorization",
  into: "GITHUB_TOKEN",
  transport: "streamable-http",
  asks: [],
  ...change,
});
const wrong = (problems: Record<string, string | false>) =>
  Object.keys(problems).filter((field) => problems[field]);

test("an unchanged preset sends its id and the key", () => {
  const github = preset({});
  const form = { ...formOf(github), secret: " key " };
  expect(wrong(problemsOf(form, github))).toEqual([]);
  expect(toConnector(form, github)).toEqual({ catalog_id: "github", secret: "key" });
});

test("a preset sends only what was changed", () => {
  const github = preset({});
  const form = { ...formOf(github), secret: "k", address: "github.company.com", header: "X-Key", into: "" };
  expect(toConnector(form, github)).toEqual({
    catalog_id: "github",
    secret: "k",
    host: "github.company.com",
    header_name: "X-Key",
    header_prefix: "",
    env_name: "",
  });
});

test("a preset that asks something sends the answers, not the address with a gap in it", () => {
  const supabase = preset({
    id: "supabase",
    address: "{project_ref}.supabase.co",
    asks: [{ id: "project_ref", label: "Project ref", placeholder: "" }],
  });
  const form = { ...formOf(supabase), secret: "k" };
  expect(wrong(problemsOf(form, supabase))).toEqual(["project_ref"]);
  const answered = { ...form, answers: { project_ref: "abc" } };
  expect(toConnector(answered, supabase)).toEqual({
    catalog_id: "supabase",
    secret: "k",
    user_fields: { project_ref: "abc" },
  });
});

test("a service people sign in to sends no key", () => {
  const notion = preset({ id: "notion-mcp", kind: "mcp", auth: "signin", address: "https://mcp.notion.com/mcp" });
  expect(wrong(problemsOf(formOf(notion), notion))).toEqual([]);
  expect(toConnector(formOf(notion), notion)).toEqual({
    catalog_id: "notion-mcp",
    mcp_transport: "streamable-http",
  });
});

test("your own API and MCP server", () => {
  const api = { ...OWN, name: "Wiki", address: "api.wiki.com", secret: "k" };
  expect(toConnector(api, null)).toEqual({
    kind: "header",
    name: "Wiki",
    host: "api.wiki.com",
    secret: "k",
    header_name: "Authorization",
    header_prefix: "Bearer ",
  });
  const open = { ...OWN, name: "Docs", kind: "mcp" as const, auth: "none" as const, address: "https://mcp.wiki.com/mcp" };
  expect(wrong(problemsOf(open, null))).toEqual([]);
  expect(toConnector(open, null)).toEqual({
    kind: "mcp",
    name: "Docs",
    mcp_url: "https://mcp.wiki.com/mcp",
    mcp_transport: "streamable-http",
  });
});

test("your own app needs the service's addresses", () => {
  const form = { ...OWN, name: "CRM", address: "crm.company.com", auth: "app" as const };
  expect(wrong(problemsOf(form, null))).toEqual(["client", "secret", "authorizeUrl", "tokenUrl"]);
});
