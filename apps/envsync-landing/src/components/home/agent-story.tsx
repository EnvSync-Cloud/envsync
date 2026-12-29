import { useCallback, useEffect, useRef, useState } from "react";

import { Agent, Bubble } from "@/components/drawings/agent";
import { button } from "@/components/ui/button";
import { Haze } from "@/components/drawings/haze";
import { Cargo, Checks, Gate, StageWires } from "@/components/home/stage-parts";
import { useBeatClock } from "@/components/home/use-beat-clock";
import { useStageWires } from "@/components/home/use-stage-wires";
import { Switch } from "@/components/ui/switch";
import { Pills } from "@/components/ui/tabs";
import { beatsOf, SCENE_IDS, SCENES, SITES } from "@/content/story";
import { flag } from "@/lib/cx";
import { advance, answer, choose, FIRST, lengthOf, pictureAt, toggle } from "@/lib/story";
import { useReducedMotion } from "@/lib/use-reduced-motion";

/** A beat that waits for an answer has no length of its own, so its step gets an average one. */
const WAITING_STEP = 2400;

export function AgentStory() {
  const [story, setStory] = useState(FIRST);
  const [visible, setVisible] = useState(false);
  const still = useReducedMotion();
  const root = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const play = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!root.current) return;
    const observer = new IntersectionObserver(
      ([entry]) => setVisible(Boolean(entry?.isIntersecting)),
      { threshold: 0.35 },
    );
    observer.observe(root.current);
    return () => observer.disconnect();
  }, []);

  const beats = beatsOf(story);
  const beat = beats[story.at];
  const scene = SCENES[story.scene];
  const running = story.playing && visible && !still;
  const id = `${story.run}-${story.scene}-${story.at}-${story.refused}`;
  const onEnd = useCallback(() => setStory(advance), []);
  const moment = useBeatClock({ id, beat, running, still, onEnd, root });
  const picture = pictureAt(story, moment);
  const trip = still ? undefined : beat.moments[moment]?.trip;
  const wires = useStageWires(stage, scene.site);

  const reply = (yes: boolean) => {
    setStory((now) => answer(now, yes));
    // The two answers leave the page, so focus goes to the button beside them.
    play.current?.focus({ preventScroll: true });
  };
  const next = () =>
    setStory((now) => choose(now, { at: now.at < beats.length - 1 ? now.at + 1 : 0 }));

  return (
    <div
      className="story mt-8"
      ref={root}
      data-broker={story.broker ? "on" : "off"}
      data-paused={flag(!running)}
    >
      <div className="justify-between items-center gap-y-4 gap-x-6 flex-wrap flex max-md:justify-items-start max-md:grid">
        <Pills
          label="Scenarios"
          value={story.scene}
          onChange={(value) => setStory((now) => choose(now, { scene: value, at: 0 }))}
          options={SCENE_IDS.map((value) => [value, SCENES[value].label] as const)}
        />
        <Switch
          label="Broker"
          checked={story.broker}
          onChange={(broker) => setStory((now) => choose(now, { broker, at: 0 }))}
          words={["off", "on"]}
        />
      </div>

      <div
        className="stage mt-4 p-6 rounded-card bg-haze-ground grid-rows-[auto_34px_auto] grid-cols-[252px_minmax(190px,1fr)_54px_300px] grid relative overflow-hidden [--gate:158px] max-xl:p-5 max-xl:grid-cols-[236px_minmax(170px,1fr)_40px_226px] max-md:mx-0 max-md:mt-3 max-md:mb-0 max-md:p-3 max-md:[--haze-low:#0b2a1d] max-md:[--haze-mid:#0e3d28] max-md:grid-rows-[auto_30px_352px_34px_auto] max-md:grid-cols-[minmax(0,1.12fr)_minmax(0,1fr)] max-md:[--gate:112px]"
        ref={stage}
        data-scene={story.scene}
      >
        <Haze look="stage" />
        {wires && <StageWires wires={wires} trip={trip} broker={story.broker} />}
        {wires && trip && (
          <Cargo key={`${id}-${moment}`} trip={trip} wires={wires} moment={`${id}-${moment}`} />
        )}

        <section
          className="stage-vault justify-self-center items-center gap-y-3 gap-x-10 py-3 px-6 border border-draw rounded-panel bg-surface [grid-area:1/1/2/5] transition-opacity duration-300 ease-[ease] flex max-md:py-3 max-md:px-4 max-md:[grid-area:1/1/2/3] max-md:justify-self-stretch max-md:grid"
          data-part="vault"
          aria-label="EnvSync vault"
        >
          <p className="text-[15px] leading-[1.4] grid">
            <b className="font-medium">EnvSync vault</b>
            <span className="text-muted text-[14px]">Encrypted by miniKMS</span>
          </p>
          <Checks key={`${story.run}-${story.scene}`} checks={picture.checks} />
        </section>

        <div className="border border-dashed border-draw rounded-card [grid-area:3/1/4/3] max-md:[grid-area:3/1/4/3]">
          <p className="py-3 px-4 text-muted text-[14px]">Your machine</p>
        </div>

        <section
          className="stage-agent px-0 pt-12 pb-10 text-center flex-col justify-end items-center text-[15px] flex pl-4 [grid-area:3/1/4/2] max-md:px-0 max-md:pt-12 max-md:pb-4 max-md:pl-2 max-md:[grid-area:3/1/4/2]"
          aria-label="Your agent"
        >
          <Bubble says={picture.says} />
          <div data-part="agent" className="w-50 mt-3 max-md:w-[min(100%,176px)]">
            <Agent
              mood={picture.mood}
              watches={trip?.to === "agent" ? trip.from : trip?.to}
              paper={!story.broker}
            />
          </div>
          <b className="font-medium mt-3">
            Your agent
            <i className="text-muted not-italic font-normal max-md:text-[14px] max-md:block">
              <span className="max-md:hidden">, </span>running Claude Code
            </i>
          </b>
          <code
            data-leak={flag(!story.broker)}
            className="text-muted text-[13px] max-md:wrap-anywhere max-md:min-h-9 max-md:text-[12px] data-leak:text-danger"
          >
            {story.broker ? scene.env.on : scene.env.off}
          </code>
        </section>

        <section
          className="stage-broker px-0 pt-12 pb-10 text-center flex-col justify-end items-center text-[15px] flex [grid-area:3/2/4/3] max-md:px-0 max-md:pt-12 max-md:pb-4 max-md:[grid-area:3/2/4/3]"
          aria-label="Broker"
        >
          <div data-part="broker">
            <Gate picture={picture} trip={trip} />
          </div>
          <b className="font-medium mt-3">Broker</b>
          <span className="text-muted max-md:min-h-9">{picture.status}</span>
        </section>

        <ul
          className="stage-sites self-center gap-3 [grid-area:3/4/4/5] m-0 p-0 list-none grid max-md:[grid-area:5/1/6/3] max-md:self-start"
          aria-label="Where calls go"
        >
          {SITES.map((site) => {
            const target = site === scene.site;
            return (
              <li
                key={site}
                data-part={site}
                data-target={flag(target)}
                className="group/site py-3 px-4 border border-line rounded-card bg-frame text-muted text-[15px] transition-[border-color,background-color,color] duration-300 ease-[ease] data-target:border-draw data-target:bg-surface data-target:text-ink"
              >
                <b className="font-medium">{site}</b>
                {/* Two boxes, so the row can grow from nothing to the height of its text. */}
                <div className="transition-[grid-template-rows] duration-400 ease-in-out grid-rows-[0fr] grid group-data-target/site:grid-rows-[1fr]">
                  <div className="min-h-0 overflow-hidden group-data-target/site:opacity-100">
                    <code className="pt-1 text-muted text-[13px] block">
                      {target ? scene.request : ""}
                    </code>
                    {target &&
                      picture.got.map(({ line, tone }) => (
                        <span
                          key={line}
                          data-tone={tone}
                          className="w-[fit-content] mt-1 animate-[say_0.25s_var(--ease-quint)] text-[14px] block data-[tone=good]:text-accent-ink data-[tone=bad]:text-danger"
                        >
                          {line}
                        </span>
                      ))}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      </div>

      <div className="steps gap-2 mt-2 flex" role="group" aria-label="Steps">
        {beats.map((step, at) => {
          const current = at === story.at;
          const state = at < story.at || story.done ? "past" : current ? "now" : undefined;
          return (
            <button
              key={`${story.run}-${at}`}
              type="button"
              aria-label={`Step ${at + 1}: ${step.title}`}
              aria-current={current ? "step" : undefined}
              style={{ flexGrow: step.waits ? WAITING_STEP : lengthOf(step) }}
              className="group/step cursor-pointer flex-[1_1_0] items-center min-w-0 h-8 grid pointer-coarse:h-11 before:rounded-mark before:[grid-area:1/1] before:h-[3px] before:content-[''] before:bg-draw before:transition-[height] before:duration-150 before:ease-[ease]"
              onClick={() => setStory((now) => choose(now, { at }))}
            >
              <i
                data-fill={flag(current && !still && !story.done)}
                className={`h-[3px] origin-[0] rounded-mark bg-ink transition-[height] duration-150 [grid-area:1/1] group-hover/step:h-[7px] ${
                  state === "past" || (state === "now" && still) ? "" : "transform-[scaleX(0)]"
                }`}
              />
            </button>
          );
        })}
      </div>

      <div className="items-center gap-4 min-h-16 mt-1 flex max-md:min-h-37.5 max-md:pt-2 max-md:flex-wrap max-md:items-start">
        <button
          ref={play}
          type="button"
          className="border border-draw cursor-pointer w-11 h-11 [transition:transform_0.16s_var(--ease-quint),background-color_0.15s] rounded-full flex-none place-items-center grid active:transform-[scale(0.94)] hover:bg-surface"
          onClick={still ? next : () => setStory(toggle)}
          aria-label={
            still ? "Next step" : story.done ? "Play again" : story.playing ? "Pause" : "Play"
          }
        >
          <PlayIcon
            shape={still ? "next" : story.done ? "again" : story.playing ? "pause" : "play"}
          />
        </button>
        <div
          aria-live={story.touring ? "off" : "polite"}
          className="flex-1 min-w-0 max-md:flex-[1_0_calc(100%_-_60px)] max-md:max-w-[calc(100%_-_60px)]"
        >
          <p
            key={beat.title}
            className="font-display font-medium text-[19px]/[1.35] tracking-[-0.012em] animate-[say_0.22s_var(--ease-quint)]"
          >
            {beat.title}
          </p>
          <span
            key={beat.text}
            className="text-muted animate-[say_0.22s_40ms_var(--ease-quint)_backwards] text-[15px] block"
          >
            {beat.text}
          </span>
        </div>
        {beat.waits && (
          <div className="gap-2 animate-[say_0.25s_var(--ease-quint)] flex-none flex max-md:pl-[calc(44px_+_16px)]">
            <button type="button" className={button("go")} onClick={() => reply(true)}>
              Yes, it’s me
            </button>
            <button type="button" className={button("soft")} onClick={() => reply(false)}>
              Not now
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

const SHAPES = {
  next: "M9.5 6L15.5 12L9.5 18",
  again: "M5 12a7 7 0 1 1 2.3 5.2M4.2 8.2L5 12.2L8.8 11.2",
  pause: "M8 6h2.8v12H8zM13.2 6H16v12h-2.8z",
  play: "M8.5 6.2v11.6L17.8 12z",
};

function PlayIcon({ shape }: { shape: keyof typeof SHAPES }) {
  const line = shape === "next" || shape === "again";
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={`fill-current w-6 h-6`}>
      <path
        className={
          line
            ? "fill-none stroke-current stroke-[1.9px] [stroke-linecap:round] [stroke-linejoin:round]"
            : undefined
        }
        d={SHAPES[shape]}
      />
    </svg>
  );
}
