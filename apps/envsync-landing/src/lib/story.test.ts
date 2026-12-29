import { describe, expect, test } from "bun:test";

import { beatsOf, SCENES } from "@/content/story";

import { advance, answer, choose, FIRST, momentAt, pictureAt, routeOf, toggle } from "./story";

const playThrough = (from = FIRST) => {
  const seen = [from];
  for (let story = from; !story.done && seen.length < 60;) {
    story = advance(story);
    seen.push(story);
  }
  return seen;
};

describe("the tour", () => {
  test("goes through every scene, then stops", () => {
    const seen = playThrough();
    expect([...new Set(seen.map(({ scene }) => scene))]).toEqual(["call", "ask", "trick"]);
    expect(seen.at(-1)).toMatchObject({ done: true, playing: false });
  });

  test("a choice ends it, so only the chosen scene plays", () => {
    const seen = playThrough(choose(FIRST, { scene: "ask", at: 0 }));
    expect([...new Set(seen.map(({ scene }) => scene))]).toEqual(["ask"]);
  });
});

describe("saying no", () => {
  const asked = {
    ...choose(FIRST, { scene: "ask" }),
    at: SCENES.ask.on.findIndex((beat) => beat.waits),
  };

  test("leads to the refusal and no key", () => {
    const refused = answer(asked, false);
    expect(beatsOf(refused)[refused.at]).toBe(SCENES.ask.no!);
    expect(pictureAt(refused, 0)).toMatchObject({ checks: ["ok", "no", null], got: [] });
  });

  test("saying yes carries on with the scene", () => {
    const allowed = answer(asked, true);
    expect(beatsOf(allowed)[allowed.at]).toBe(SCENES.ask.on[asked.at + 1]);
  });
});

test("the secret never reaches the site of an injection while the broker is on", () => {
  const { on } = SCENES.trick;
  const end = pictureAt(
    { ...FIRST, scene: "trick", at: on.length - 1 },
    on.at(-1)!.moments.length - 1,
  );
  expect(end.got.every(({ tone }) => tone !== "bad")).toBe(true);
});

test("playing again starts over", () => {
  const end = playThrough().at(-1)!;
  expect(toggle(end)).toMatchObject({ at: 0, done: false, playing: true, run: end.run + 1 });
});

test("momentAt finds the moment and how far through it is", () => {
  const moments = [{ ms: 100 }, { ms: 200 }];
  expect(momentAt(moments, 50)).toEqual({ index: 0, part: 0.5 });
  expect(momentAt(moments, 200)).toEqual({ index: 1, part: 0.5 });
  expect(momentAt(moments, 300)).toEqual({ index: 1, part: 1 });
});

test("routes run backwards when something returns", () => {
  expect(routeOf({ from: "agent", to: "broker", cargo: "call" })).toEqual({
    route: "agent",
    back: false,
  });
  expect(routeOf({ from: "site", to: "broker", cargo: "reply" })).toEqual({
    route: "site",
    back: true,
  });
  expect(routeOf({ from: "agent", to: "site", cargo: "leak" })).toEqual({
    route: "direct",
    back: false,
  });
});
