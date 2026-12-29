import { type CSSProperties, useEffect, useRef, useState } from "react";

import { flag } from "@/lib/cx";

const STOPS = [
  { id: "main", label: "Start", text: "The dashboard" },
  { id: "agent-calls", label: "Agent Access", text: "Watch a call go out" },
  { id: "secret-rules", label: "Secret management", text: "Seven rules" },
  { id: "key-path", label: "miniKMS", text: "Locks inside locks" },
  { id: "integrations", label: "Integrations", text: "Where keys can go" },
  { id: "use-cases", label: "Use cases", text: "Six jobs, six pages" },
  { id: "open-source", label: "Open source", text: "Read the code" },
];

/** Lines beside the page that show where you are. Only wide screens with a mouse have room for it. */
export function SideRail() {
  const [here, setHere] = useState("main");
  /** Where the pointer is along the list, in stops. */
  const [pointer, setPointer] = useState<number | null>(null);
  const list = useRef<HTMLUListElement>(null);

  useEffect(() => {
    let frame = 0;
    const measure = () => {
      frame = 0;
      const line = innerHeight * 0.45;
      const passed = STOPS.filter(({ id }) => {
        const section = document.getElementById(id);
        return id === "main" || (section && section.getBoundingClientRect().top < line);
      });
      setHere(passed.at(-1)?.id ?? "main");
    };
    const queue = () => {
      frame ||= requestAnimationFrame(measure);
    };
    measure();
    addEventListener("scroll", queue, { passive: true });
    addEventListener("resize", queue);
    return () => {
      cancelAnimationFrame(frame);
      removeEventListener("scroll", queue);
      removeEventListener("resize", queue);
    };
  }, []);

  const swell = (at: number) =>
    pointer === null
      ? 0
      : Math.max(0, Math.cos((Math.min(3, Math.abs(at - pointer)) / 3) * (Math.PI / 2)));
  const named = pointer === null ? -1 : Math.round(pointer);

  return (
    <nav
      className="z-30 left-[max(0px,(100%_-_var(--page))_/_2_-_22px)] transition-[opacity,visibility] duration-250 ease-[ease] hidden fixed top-[50%] [translate:0_-50%] data-away:opacity-0 data-away:invisible min-[1300px]:pointer-fine:block"
      data-away={flag(here === "main")}
      aria-label="On this page"
      onPointerLeave={() => setPointer(null)}
    >
      <ul
        ref={list}
        className="py-2 pr-0 pl-6 m-0 list-none"
        onPointerMove={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          const at = ((event.clientY - box.top) / box.height) * STOPS.length - 0.5;
          setPointer(Math.min(STOPS.length - 1, Math.max(0, at)));
        }}
      >
        {STOPS.map(({ id, label, text }, at) => (
          <li key={id} style={{ "--swell": swell(at) } as CSSProperties}>
            <a
              href={`#${id}`}
              className="group/stop items-center w-13 h-6.5 no-underline flex relative"
              aria-current={here === id ? "location" : undefined}
              onFocus={(event) => event.currentTarget.matches(":focus-visible") && setPointer(at)}
              onBlur={() => setPointer(null)}
            >
              <i className="h-0.5 w-6.5 origin-[0] transform-[scaleX(calc(0.5_+_0.5_*_var(--swell)))] rounded-mark bg-mark opacity-[calc(0.55+0.45*var(--swell))] [transition:transform_0.14s_var(--ease-quint),background-color_0.2s,opacity_0.14s] group-aria-[current]/stop:transform-[scaleX(calc(0.8_+_0.2_*_var(--swell)))] group-aria-[current]/stop:bg-accent group-aria-[current]/stop:opacity-100" />
              <span
                data-named={flag(named === at)}
                className="py-2 px-3 border border-line rounded-card bg-frame text-muted whitespace-nowrap opacity-0 [transition:opacity_0.12s,transform_0.16s_var(--ease-quint)] pointer-events-none text-[14px] leading-[1.4] grid absolute left-10 transform-[translate(-5px)] data-named:opacity-100 data-named:transform-none"
              >
                <b className="text-ink font-medium">{label}</b>
                {text}
              </span>
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
