import { useNavigate } from "@tanstack/react-router";
import { type CSSProperties, type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from "react";

import { Button, IconButton } from "@/components/ui/button";
import { loadTour, recordTour } from "@/data/tour.functions";
import { projectPath } from "@/lib/nav";
import { tour } from "@/lib/signals";
import { NARROW } from "@/lib/use-narrow";
import { useAccess, useProjectOrNull, useShell } from "@/lib/use-shell";

type Stop = { to: string; at: string; title: string; text: string };

function useStops(): Stop[] {
  const { projects } = useShell();
  const current = useProjectOrNull();
  const can = useAccess();
  const project = current ?? projects[0];
  const list = ".page-main .grid, .page-main .empty";
  const stops: (Stop | false | undefined)[] = [
    {
      to: "/projects",
      at: ".page-main .project-card, .page-main .empty",
      title: "Everything starts with a project",
      text: "One for each app or service. It holds the values that app needs, and who may see them.",
    },
    project && {
      to: projectPath(project.id, project.secrets ? "secrets" : "variables"),
      at: list,
      title: "Values, side by side",
      text: "Compare shows where your environments differ, so a missing key is easy to spot.",
    },
    project &&
      can.requests && {
        to: projectPath(project.id, "approvals"),
        at: ".page-main > .split, .page-main .empty",
        title: "Someone looks before it ships",
        text: "A protected environment changes only after an admin says yes, whether a person or an agent asked.",
      },
    can.admin &&
      can.has("agentic_vault") && {
        to: "/agents",
        at: list,
        title: "Agents reach only what you allow",
        text: "Put the services one job needs in a group. An agent started with it gets those, for a short time, and nothing else.",
      },
    can.has("agent_chat") && {
      to: "/ai-providers",
      at: list,
      title: "One door to the models",
      text: "Your model key stays here. You see calls and cost, and policies set the limits.",
    },
    {
      to: "/projects",
      at: ".side-search",
      title: "Get anywhere fast",
      text: "Search for a key, a page or a person from any screen. On a keyboard, press ? to see every shortcut.",
    },
  ];
  return stops.filter((stop) => !!stop);
}

const CARD = 356;

function placeCard(box: DOMRect | null): CSSProperties | undefined {
  if (!box || matchMedia(NARROW).matches) return undefined;
  const top = (value: number) => Math.max(16, Math.min(value, innerHeight - 240));
  const left = (value: number) => Math.max(16, Math.min(value, innerWidth - CARD));
  if (box.right + CARD < innerWidth) return { left: box.right + 14, top: top(box.top) };
  if (box.bottom + 210 < innerHeight) return { left: left(box.left), top: box.bottom + 14 };
  return { left: left(box.left + 20), top: top(Math.min(box.bottom, innerHeight) - 210) };
}

const same = (a: DOMRect | null, b: DOMRect | null) =>
  a === b || (a && b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height);

export function Tour() {
  const stops = useStops();
  const navigate = useNavigate();
  const [index, setIndex] = useState<number | null>(null);
  const [box, setBox] = useState<DOMRect | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const stop = index === null ? null : stops[index];

  // Progress is only a nicety, so a failed save never gets in anyone's way.
  const record = (event: "started" | "completed" | "skipped") =>
    void recordTour({ data: event }).catch(() => {});
  const start = () => {
    setIndex(0);
    record("started");
  };
  tour.useSignal(start);
  useEffect(() => {
    let current = true;
    loadTour().then(
      (state) => current && state.autoStart && start(),
      () => {},
    );
    return () => {
      current = false;
    };
  }, []);

  useLayoutEffect(() => {
    if (!stop) return;
    void navigate({ to: stop.to });
    let frame = 0;
    const follow = () => {
      const next = document.querySelector(stop.at)?.getBoundingClientRect() ?? null;
      setBox((now) => (same(now, next) ? now : next));
      frame = requestAnimationFrame(follow);
    };
    follow();
    const focus = setTimeout(() => card.current?.focus(), 60);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(focus);
    };
  }, [index]);

  if (!stop || index === null) return null;
  const last = index === stops.length - 1;
  const end = (event: "completed" | "skipped") => {
    setIndex(null);
    record(event);
  };
  const next = () => (last ? end("completed") : setIndex(index + 1));
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") end("skipped");
    else if (event.key === "ArrowRight" && !last) next();
    else if (event.key === "ArrowLeft" && index) setIndex(index - 1);
  };
  const light = box && box.width > 0 && box.x >= 0;
  return (
    <div className="tour" onKeyDown={onKeyDown}>
      {light && (
        <i
          className="tour-light"
          style={{
            left: box.left - 4,
            top: Math.max(2, box.top - 4),
            width: Math.min(box.width, innerWidth - box.left - 4) + 8,
            height: Math.min(box.height, innerHeight - Math.max(0, box.top) - 8) + 8,
          }}
        />
      )}
      <div
        ref={card}
        className="tour-card"
        role="dialog"
        aria-modal="false"
        aria-labelledby="tour-title"
        tabIndex={-1}
        style={placeCard(box)}
      >
        <header>
          <small>
            {index + 1} of {stops.length}
          </small>
          <IconButton icon="Close" label="Leave the tour" onClick={() => end("skipped")} />
        </header>
        <h2 id="tour-title">{stop.title}</h2>
        <p>{stop.text}</p>
        <footer>
          {index > 0 && (
            <Button look="ghost" onClick={() => setIndex(index - 1)}>
              Back
            </Button>
          )}
          <Button look="main" onClick={next}>
            {last ? "Done" : "Next"}
          </Button>
        </footer>
      </div>
    </div>
  );
}
