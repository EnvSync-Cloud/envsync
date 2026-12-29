import {
  type Beat,
  beatsOf,
  type Moment,
  type Picture,
  SCENE_IDS,
  SCENES,
  type SceneId,
  type Trip,
} from "@/content/story";

interface Story {
  scene: SceneId;
  broker: boolean;
  at: number;
  refused: boolean;
  playing: boolean;
  done: boolean;
  /** Nobody has touched it yet, so it goes through every scene by itself. */
  touring: boolean;
  /** Goes up whenever something starts over, so the drawing starts over too. */
  run: number;
}

export const FIRST: Story = {
  scene: "call",
  broker: true,
  at: 0,
  refused: false,
  playing: true,
  done: false,
  touring: true,
  run: 0,
};

/** What a visitor's choice changes. Any choice ends the tour and starts the beat again. */
export const choose = (story: Story, choice: Partial<Story>): Story => ({
  ...story,
  touring: false,
  done: false,
  refused: false,
  playing: true,
  run: story.run + 1,
  ...choice,
});

export const answer = (story: Story, yes: boolean): Story => ({
  ...story,
  at: story.at + 1,
  refused: !yes,
  playing: true,
  touring: story.touring && yes,
});

export function toggle(story: Story): Story {
  if (story.done) {
    return { ...story, at: 0, refused: false, done: false, playing: true, run: story.run + 1 };
  }
  return { ...story, playing: !story.playing, touring: story.touring && !story.playing };
}

/** The beat ran out: on to the next one, the next scene, or the end. */
export function advance(story: Story): Story {
  if (story.at < beatsOf(story).length - 1) return { ...story, at: story.at + 1 };
  const next = SCENE_IDS[SCENE_IDS.indexOf(story.scene) + 1];
  if (story.touring && next) {
    return { ...story, scene: next, at: 0, refused: false, run: story.run + 1 };
  }
  return { ...story, playing: false, done: true, touring: false };
}

/** Everything drawn at one moment: the opening picture with each change so far on top. */
export function pictureAt(story: Story, moment: number): Picture {
  const { opens } = SCENES[story.scene];
  const picture: Picture = {
    ...opens[story.broker ? "on" : "off"],
    gate: story.broker ? "idle" : "off",
    status: story.broker ? "Waiting for a call" : "Off",
    checks: [null, null, null],
    got: [],
  };
  beatsOf(story)
    .slice(0, story.at + 1)
    .forEach((beat, at) => {
      const seen = at < story.at ? beat.moments : beat.moments.slice(0, moment + 1);
      for (const { ms: _ms, trip: _trip, ...change } of seen) Object.assign(picture, change);
    });
  return picture;
}

export const lengthOf = (beat: Beat) => beat.moments.reduce((sum, { ms }) => sum + ms, 0);

/** The moment playing at `ms` into a beat, and how far through it is. */
export function momentAt(moments: Moment[], ms: number) {
  let left = ms;
  for (const [index, moment] of moments.entries()) {
    if (left < moment.ms) return { index, part: Math.max(0, left / moment.ms) };
    left -= moment.ms;
  }
  return { index: moments.length - 1, part: 1 };
}

export type Route = "agent" | "vault" | "site" | "direct";

/** Which wire a trip takes. Every wire is drawn outwards from the broker, except `agent`. */
export function routeOf({ from, to }: Trip): { route: Route; back: boolean } {
  const ends = [from, to];
  if (!ends.includes("broker")) return { route: "direct", back: from === "site" };
  if (ends.includes("agent")) return { route: "agent", back: from === "broker" };
  return { route: ends.includes("vault") ? "vault" : "site", back: to === "broker" };
}
