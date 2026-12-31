import { useSyncExternalStore } from "react";

const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

type Moment = string | number | Date;
const ms = (at: Moment) => new Date(at).getTime();
const number = new Intl.NumberFormat("en-US");

export const formatNumber = (value: number) => number.format(value);
export const count = (value: number, one: string, many = `${one}s`) =>
  `${number.format(value)} ${value === 1 ? one : many}`;

const never = () => () => {};
/** False on the server and during hydration, when the visitor's time zone isn't known yet. */
export const useHydrated = () =>
  useSyncExternalStore(
    never,
    () => true,
    () => false,
  );

const zone = (local: boolean) => (local ? undefined : "UTC");

export function formatDay(at: Moment, local = true) {
  const sameYear = new Date(at).getFullYear() === new Date().getFullYear();
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: sameYear ? undefined : "numeric",
    timeZone: zone(local),
  }).format(ms(at));
}

export const formatClock = (at: Moment, local = true) =>
  new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: zone(local),
  }).format(ms(at));

export const formatMoment = (at: Moment, local = true) =>
  `${formatDay(at, local)}, ${formatClock(at, local)}`;

export function timeAgo(at: Moment, local = true) {
  const minutes = Math.floor((Date.now() - ms(at)) / MINUTE);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "Yesterday";
  return days < 30 ? `${days} days ago` : formatDay(at, local);
}

export function timeLeft(at: Moment) {
  const days = Math.ceil((ms(at) - Date.now()) / DAY);
  if (days <= 0) return "Expired";
  if (days === 1) return "in 1 day";
  return days < 60 ? `in ${days} days` : formatDay(at);
}

const letters = new Intl.Segmenter();
const firstLetter = (word: string) => [...letters.segment(word)][0]?.segment ?? "";

export function initials(name: string) {
  const words = name
    .trim()
    .split(/\s+/)
    .filter((word) => word && !/^(jr|sr|ii|iii|iv)\.?$/i.test(word));
  const [first] = words;
  if (!first) return "?";
  const last = words.length > 1 ? firstLetter(words[words.length - 1] ?? "") : "";
  return (firstLetter(first) + last).toUpperCase();
}
