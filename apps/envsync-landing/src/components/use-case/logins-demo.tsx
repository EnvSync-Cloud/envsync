import { useEffect, useRef, useState } from "react";

import { button } from "@/components/ui/button";
import { announce } from "@/lib/announce";
import { flag } from "@/lib/cx";

const LENGTHS = [15, 30, 60];
const NAMES = ["envsync_k7q2", "envsync_m4x9", "envsync_t1w6", "envsync_b8r3", "envsync_h5z0"];
const MOST = 3;
const MINUTE = 60_000;

interface Login {
  id: number;
  name: string;
  who: string;
  minutes: number;
  /** When it ends, in milliseconds since the page opened. */
  until: number;
}

const countdown = (ms: number) =>
  `${Math.floor(ms / MINUTE)}:${String(Math.floor((ms % MINUTE) / 1000)).padStart(2, "0")}`;

/** Milliseconds since the page opened. Starts at 0 so the built page and the first render agree. */
function useElapsed() {
  const [elapsed, setElapsed] = useState(0);
  const opened = useRef(0);
  useEffect(() => {
    opened.current = Date.now();
    const timer = setInterval(() => setElapsed(Date.now() - opened.current), 1000);
    return () => clearInterval(timer);
  }, []);
  return elapsed;
}

export function LoginsDemo() {
  const now = useElapsed();
  const [minutes, setMinutes] = useState(15);
  const [made, setMade] = useState(1);
  const [logins, setLogins] = useState<Login[]>([
    { id: 0, name: NAMES[0], who: "report-writer", minutes: 15, until: 6.2 * MINUTE },
  ]);
  const open = logins.filter(({ until }) => until > now);
  const full = open.length >= MOST;

  const ask = () => {
    const name = NAMES[made % NAMES.length];
    setLogins([
      ...open,
      { id: made, name, who: "your agent", minutes, until: now + minutes * MINUTE },
    ]);
    setMade(made + 1);
    announce(`${name} was made for ${minutes} minutes.`);
  };
  const end = ({ id, name }: Login) => {
    setLogins(open.filter((login) => login.id !== id));
    announce(`${name} was removed.`);
  };

  return (
    <div className="gap-5 grid-cols-[330px_minmax(0,1fr)] grid max-lg:grid-cols-[280px_minmax(0,1fr)] max-md:grid-cols-1">
      <div className="border border-draw rounded-card bg-surface [--slider-ground:var(--color-surface)] p-6 flex-col items-start flex max-md:p-4">
        <p>
          <b className="font-display font-medium text-[20px]/[1.3] tracking-[-0.018em] block">
            Ask for a login
          </b>
          <span className="mt-1 text-muted text-[16px] block">
            It may read orders, customers and products.
          </span>
        </p>
        <div
          role="group"
          aria-label="How long it lasts"
          className="gap-2 w-full mx-0 mt-4 mb-3 flex"
        >
          {LENGTHS.map((length) => (
            <button
              key={length}
              type="button"
              aria-pressed={length === minutes}
              onClick={() => setMinutes(length)}
              className="border border-draw rounded-control min-h-11 text-muted cursor-pointer flex-1 text-[15px] font-medium transition-[border-color,color] duration-150 ease-[ease] aria-pressed:border-ink aria-pressed:text-ink hover:text-ink"
            >
              {length} min
            </button>
          ))}
        </div>
        <button
          type="button"
          className={button("main", "md", "w-full")}
          onClick={ask}
          disabled={full}
        >
          {full ? "End one first" : "Get a login"}
        </button>
        <pre className="w-full mx-0 mt-4 mb-0 py-3 px-4 rounded-control bg-frame overflow-x-auto">
          <code className="whitespace-pre text-muted text-[13px] leading-[1.7] block">
            GRANT SELECT ON
          </code>
          <code className="whitespace-pre text-muted text-[13px] leading-[1.7] block">
            {"  orders, customers, products"}
          </code>
          <code className="whitespace-pre text-muted text-[13px] leading-[1.7] block">
            {'TO "{{name}}";'}
          </code>
        </pre>
      </div>
      <div className="border border-draw rounded-card bg-surface [--slider-ground:var(--color-surface)] p-6 max-md:p-4">
        <h3 className="font-sans font-normal text-[15px]/[1.4] text-muted">Users in shop_db</h3>
        <ul className="min-h-75 mx-0 mt-2 mb-0 p-0 list-none max-md:min-h-72.5">
          <li className="items-center gap-y-0 gap-x-4 border-b border-b-draw grid-cols-[minmax(0,1fr)_auto_auto] min-h-18.5 grid relative max-md:gap-y-0 max-md:gap-x-3 data-new:animate-[rise-small_0.35s_var(--ease-quint)]">
            <p>
              <code className="text-[15px]">shop_admin</code>
              <span className="text-muted text-[15px] block">
                Only EnvSync signs in with this one
              </span>
            </p>
            <b className="font-sans font-normal text-[15px]/[1] text-muted">Always there</b>
          </li>
          {open.map((login) => {
            const left = login.until - now;
            return (
              <li
                key={login.id}
                data-new={flag(login.id)}
                className="items-center gap-y-0 gap-x-4 border-b border-b-draw grid-cols-[minmax(0,1fr)_auto_auto] min-h-18.5 grid relative max-md:gap-y-0 max-md:gap-x-3 data-new:animate-[rise-small_0.35s_var(--ease-quint)]"
              >
                <p>
                  <code className="text-[15px]">{login.name}</code>
                  <span className="text-muted text-[15px] block">For {login.who}, read only</span>
                </p>
                <b role="timer" className="font-display font-medium text-[21px]/[1] tabular-nums">
                  {countdown(left)}
                </b>
                <button
                  type="button"
                  onClick={() => end(login)}
                  aria-label={`End ${login.name} now`}
                  className="min-h-11 py-0 px-1 text-ink underline decoration-line-strong underline-offset-4 cursor-pointer text-[15px] font-medium"
                >
                  End now
                </button>
                <i
                  className="bg-accent origin-[0] h-0.5 transition-[transform] duration-1000 ease-[linear] absolute inset-x-0 -bottom-px"
                  style={{ transform: `scaleX(${left / (login.minutes * MINUTE)})` }}
                />
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
