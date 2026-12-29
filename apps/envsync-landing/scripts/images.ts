/**
 * Draws the app icons and one share image for each page in `SEARCH_PAGES`.
 * Run it after changing a headline or the logo: `bun run images`.
 * It needs Playwright's Chromium (`bunx playwright install chromium`), or the path of
 * another one in `CHROMIUM_PATH`.
 */
import { mkdir, readdir, rm } from "node:fs/promises";
import { resolve } from "node:path";

import { chromium } from "@playwright/test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { Logo, RING_PATH } from "../src/components/drawings/logo";
import { SEARCH_PAGES, shareImage } from "../src/content/search";
import { SHARE_SIZE } from "../src/lib/seo";

const PUBLIC = resolve(import.meta.dir, "../public");
const base64 = async (path: string) =>
  Buffer.from(await Bun.file(`${PUBLIC}/${path}`).arrayBuffer()).toString("base64");

const ring = (color: string, dot = "#f1f0ee") => `
  <path d="${RING_PATH}" fill="none" stroke="${color}" stroke-width="5" stroke-linecap="round"/>
  <circle cx="16" cy="16" r="4.1" fill="${dot}"/>`;

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const page = await browser.newPage({ viewport: SHARE_SIZE });

/** `round` cuts the corners. Phones cut their own, so the icons they use are full squares. */
async function icon(size: number, round: boolean, scale = 24) {
  await page.setViewportSize({ width: size, height: size });
  const inset = 512 - 16 * scale;
  await page.setContent(`<style>*{margin:0}svg{display:block}</style>
    <svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 1024 1024">
      <rect width="1024" height="1024" rx="${round ? 236 : 0}" fill="#0d2517"/>
      <g transform="translate(${inset} ${inset}) scale(${scale})">${ring("#1dc379")}</g>
    </svg>`);
  return page.screenshot({ omitBackground: true });
}

/** An .ico is a short table of contents followed by ordinary PNG files. */
function ico(images: { size: number; png: Buffer }[]) {
  const head = Buffer.alloc(6 + images.length * 16);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(({ size, png }, at) => {
    const entry = 6 + at * 16;
    head.writeUInt8(size, entry);
    head.writeUInt8(size, entry + 1);
    head.writeUInt16LE(1, entry + 4);
    head.writeUInt16LE(32, entry + 6);
    head.writeUInt32LE(png.length, entry + 8);
    head.writeUInt32LE(offset, entry + 12);
    offset += png.length;
  });
  return Buffer.concat([head, ...images.map(({ png }) => png)]);
}

const small: { size: number; png: Buffer }[] = [];
for (const size of [16, 32, 48]) small.push({ size, png: await icon(size, true) });
await Bun.write(`${PUBLIC}/favicon.ico`, ico(small));
await Bun.write(`${PUBLIC}/apple-touch-icon.png`, await icon(180, false));
await Bun.write(`${PUBLIC}/icon-192.png`, await icon(192, true));
await Bun.write(`${PUBLIC}/icon-512.png`, await icon(512, true));
// Android may cut this one down to a circle, so the ring keeps further from the edge.
await Bun.write(`${PUBLIC}/icon-maskable.png`, await icon(512, false, 19));

const logo = renderToStaticMarkup(createElement(Logo));
const [display, sans] = await Promise.all(
  ["fonts/FunnelDisplay.woff2", "fonts/FunnelSans.woff2"].map(base64),
);
await mkdir(`${PUBLIC}/share`, { recursive: true });
for (const file of await readdir(`${PUBLIC}/share`)) await rm(`${PUBLIC}/share/${file}`);
await page.setViewportSize(SHARE_SIZE);
for (const [path, { headline, crumb }] of Object.entries(SEARCH_PAGES)) {
  await page.setContent(`<style>
    @font-face{font-family:D;src:url(data:font/woff2;base64,${display});font-weight:300 800}
    @font-face{font-family:S;src:url(data:font/woff2;base64,${sans});font-weight:300 800}
    *{margin:0;box-sizing:border-box}
    body{width:1200px;height:630px;overflow:hidden;position:relative;color:#f1f0ee;
      background:radial-gradient(ellipse 70% 95% at 100% 105%,#17694499,transparent 70%),#0a0a0a}
    .ring{position:absolute;right:-190px;bottom:-240px;width:760px}
    .brand{position:absolute;left:72px;top:60px;--color-accent:#1dc379}
    .brand svg{width:290px}
    .crumb{position:absolute;right:72px;top:74px;font:500 26px S;color:#2bda8b}
    h1{position:absolute;left:72px;bottom:128px;width:850px;font:500 76px/1.06 D;
      letter-spacing:-.034em;text-wrap:balance}
    .site{position:absolute;left:72px;bottom:62px;font:400 28px S;color:#a3a3a3}
  </style>
  <svg class="ring" viewBox="2 2 28 28">${ring("#123324", "#1b4d35")}</svg>
  <div class="brand">${logo}</div>
  ${crumb ? `<p class="crumb">${crumb}</p>` : ""}
  <h1>${headline}</h1><p class="site">envsync.cloud</p>`);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: PUBLIC + shareImage(path) });
}

await browser.close();
