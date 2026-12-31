import { expect, test } from "bun:test";

import { arrivesAs, type Send, sendTitle, stepsOf, whatHappened } from "./places";
import { serviceLogos } from "./service-logos";
import { services } from "./services";

test("every service has a logo and one entry", () => {
  expect(new Set(services.map(({ id }) => id)).size).toBe(28);
  expect(services.filter(({ id }) => !serviceLogos[id])).toEqual([]);
});

test("a prefix joins the key the way the API joins it", () => {
  expect(arrivesAs("", "DATABASE_URL")).toBe("DATABASE_URL");
  expect(arrivesAs(" my shop ", "DATABASE_URL")).toBe("MY_SHOP_DATABASE_URL");
  expect(arrivesAs("shop_", "DATABASE_URL")).toBe("SHOP_DATABASE_URL");
  expect(arrivesAs("--", "A.B")).toBe("A_B");
});

const send: Send = {
  id: "1",
  projectId: "p",
  service: "github",
  state: "done",
  at: "",
  seconds: 1,
  by: null,
  error: null,
  keys: 1,
  places: [],
};

test("a send is named by its place, its number of places, or its service", () => {
  const place = { id: "m", env: "e", target: "acme/shop", remote: "main" };
  expect(sendTitle(send)).toBe("GitHub");
  expect(sendTitle({ ...send, places: [place] })).toBe("acme/shop");
  expect(sendTitle({ ...send, places: [place, place] })).toBe("2 places");
  expect(whatHappened(send)).toBe("1 key sent");
  expect(whatHappened({ ...send, keys: null })).toBe("Sent");
});

const read = {
  action: "payload_compiled",
  result: "success",
  details: { mapping_id: "m", env_type_name: "Production", env_count: 2, secret_count: 1 },
};
const applied = { action: "provider_sync_applied", result: "success", details: { mapping_id: "m", written_count: 3 } };
const failed = { action: "sync_run_failed", result: "error", details: { error: "no" } };

test("steps say how far a send got", () => {
  expect(stepsOf([read, applied], "vercel")).toEqual([
    { text: "Read 3 keys in Production" },
    { text: "Sent 3 keys to Vercel from Production" },
  ]);
  expect(stepsOf([read, failed], "vercel").at(-1)).toEqual({ text: "Couldn't send them to Vercel", bad: true });
  expect(stepsOf([read, applied, failed], "vercel").at(-1)).toEqual({
    text: "Stopped before sending any more",
    bad: true,
  });
  expect(stepsOf([failed], "vercel")).toEqual([{ text: "Stopped before anything was sent", bad: true }]);
});
