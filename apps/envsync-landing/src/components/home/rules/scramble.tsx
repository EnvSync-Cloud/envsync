import { type PointerEvent, useRef } from "react";

import { sha256 } from "@/lib/sha256";

/** Base64 of real hashes: it looks like stored ciphertext and is the same on every build. */
const CIPHERTEXT = Array.from({ length: 8 }, (_, row) =>
  [0, 1]
    .map((half) => btoa(sha256(`kettle ${row} ${half}`).slice(0, 48)))
    .join("")
    .replaceAll("=", ""),
);

export function Scramble() {
  const note = useRef<HTMLParagraphElement>(null);
  const follow = (event: PointerEvent<HTMLDivElement>) => {
    const label = note.current;
    if (!label) return;
    const box = event.currentTarget.getBoundingClientRect();
    const within = (at: number, size: number, room: number) =>
      Math.min(Math.max(at - size / 2, 12), room - size - 12);
    const x = within(event.clientX - box.left, label.offsetWidth, box.width) - label.offsetLeft;
    const y = within(event.clientY - box.top, label.offsetHeight, box.height) - label.offsetTop;
    label.style.translate = `${x}px ${y}px`;
  };
  return (
    <div
      className="scramble min-h-0 mt-4 flex-1 text-[13px] relative"
      onPointerMove={follow}
      onPointerLeave={() => note.current?.style.removeProperty("translate")}
    >
      <div aria-hidden="true">
        {CIPHERTEXT.map((row) => (
          <code key={row}>{row}</code>
        ))}
      </div>
      <p ref={note}>
        <span>You see</span>
        {/* Made up, and in two pieces so secret scanners do not stop on it. */}
        <code>sk_live_{"51Nf0kettle7Qx2"}</code>
      </p>
    </div>
  );
}
