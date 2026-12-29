import type { Wires } from "@/components/home/use-stage-wires";
import { ringPath } from "@/components/drawings/rings";
import type { Check, Picture, Trip } from "@/content/story";
import { flag } from "@/lib/cx";
import { routeOf } from "@/lib/story";

const KEY = "M7 5a3.2 3.2 0 1 0 0 .01M10.2 5H16M13.5 5v2.6M16 5v2";

export function StageWires({
  wires,
  trip,
  broker,
}: {
  wires: Wires;
  trip?: Trip;
  broker: boolean;
}) {
  const live = trip && routeOf(trip);
  const bad = trip?.cargo === "leak" || trip?.cargo === "no";
  return (
    <svg className="stage-wires" width={wires.width} height={wires.height} aria-hidden="true">
      {(broker ? (["agent", "vault", "site"] as const) : (["direct"] as const)).map((route) => (
        <path
          key={route}
          d={wires.lines[route]}
          data-live={flag(live?.route === route)}
          data-back={flag(live?.route === route && live.back)}
          data-leak={flag(bad)}
        />
      ))}
    </svg>
  );
}

export function Cargo({ trip, wires, moment }: { trip: Trip; wires: Wires; moment: string }) {
  const { route, back } = routeOf(trip);
  return (
    <i
      className="cargo"
      data-cargo={trip.cargo}
      data-moment={moment}
      data-back={flag(back)}
      data-fade={trip.from === "agent" ? "in" : trip.to === "agent" ? "out" : undefined}
      style={{
        offsetPath: `path("${wires.ways[route]}")`,
        offsetDistance: back ? "100%" : "0%",
        opacity: trip.from === "agent" ? 0 : 1,
      }}
      aria-hidden="true"
    >
      {(trip.cargo === "key" || trip.cargo === "leak") && (
        <svg viewBox="0 0 20 10">
          <path d={KEY} />
        </svg>
      )}
    </i>
  );
}

function opensTo({ gate, checks }: Picture, trip?: Trip) {
  if (trip?.from === "broker") return trip.to;
  if (trip?.to === "broker") return trip.from;
  if (gate === "check" && checks[0]) return "vault";
  if (gate === "key" || gate === "open" || gate === "empty") return "site";
}

export function Gate({ picture, trip }: { picture: Picture; trip?: Trip }) {
  const { gate, checks, got } = picture;
  const holds =
    gate === "check" ||
    gate === "you" ||
    gate === "key" ||
    (gate === "empty" && !trip && !got.length);
  return (
    <svg
      viewBox="0 0 200 200"
      className="gate"
      data-gate={gate}
      data-opens={opensTo(picture, trip)}
      aria-hidden="true"
    >
      {[88, 65, 42].map((radius, at) => (
        <path
          key={radius}
          d={ringPath(radius)}
          pathLength="1"
          data-check={gate === "check" || gate === "you" ? (checks[at] ?? undefined) : undefined}
        />
      ))}
      <rect
        className="gate-dot"
        x="90"
        y="90"
        width="20"
        height="20"
        rx="7"
        data-holds={flag(holds)}
      />
      {gate === "key" && (
        <g className="gate-key">
          <rect x="79.5" y="86" width="41" height="28" rx="10" />
          <path d={KEY} transform="translate(87.5 93.75) scale(1.25)" />
        </g>
      )}
    </svg>
  );
}

const CHECKS = ["Your role", "Live session", "Host and path"];
const RESULT = { ok: ": passed", no: ": failed" };

export function Checks({ checks }: { checks: Check[] }) {
  return (
    <ul className="gap-y-2 gap-x-6 flex-wrap m-0 p-0 text-[15px] list-none flex max-md:justify-between max-md:gap-2 max-md:text-[13px]">
      {CHECKS.map((name, at) => {
        const state = checks[at] ?? undefined;
        return (
          <li
            key={name}
            data-state={state}
            className="group/check items-center gap-2 text-muted transition-[color] duration-250 ease-[ease] flex max-md:gap-1 data-state:text-ink"
          >
            <svg
              viewBox="0 0 24 24"
              aria-hidden="true"
              className="fill-none w-5 h-5 stroke-draw stroke-[1.8px] [stroke-linecap:round] [stroke-linejoin:round] transition-[stroke] duration-250 ease-[ease] max-md:w-4 max-md:h-4 group-data-[state=ok]/check:stroke-accent group-data-[state=no]/check:stroke-danger"
            >
              <circle cx="12" cy="12" r="9" />
              <path
                className="[stroke-dasharray:1] [stroke-dashoffset:1px] opacity-0 [transition:stroke-dashoffset_0.3s_var(--ease-quint),opacity_10ms] group-data-state/check:opacity-100 group-data-state/check:[stroke-dashoffset:0]"
                d={
                  state === "no"
                    ? "M8.5 8.5L15.5 15.5M15.5 8.5L8.5 15.5"
                    : "M8 12.3L11 15.2L16.2 9.2"
                }
                pathLength="1"
              />
            </svg>
            {name}
            <span className="sr-only">{state ? RESULT[state] : ": not checked yet"}</span>
          </li>
        );
      })}
    </ul>
  );
}
