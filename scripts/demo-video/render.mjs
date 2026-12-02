// Draws the film frame by frame from the footage of capture.mjs.
//   node scripts/demo-video/render.mjs <footageDir> <framesDir>            every frame, as f_00000.jpg …
//   node scripts/demo-video/render.mjs <footageDir> <framesDir> 1.0,9.5    only the stills at those seconds
import { createRequire } from "node:module"; import { readFileSync, writeFileSync, mkdirSync } from "node:fs"; import path from "node:path"; import { fileURLToPath, pathToFileURL } from "node:url";
const { chromium } = createRequire(import.meta.url)("playwright");
const dir = path.dirname(fileURLToPath(import.meta.url));
const [, , footageArg, outArg, only] = process.argv;
if (!footageArg || !outArg) { console.error("usage: render.mjs <footageDir> <framesDir> [seconds,…]"); process.exit(1); }
const footage = path.resolve(footageArg), out = path.resolve(outArg);
const FPS = 30, WORKERS = 3;
mkdirSync(out, { recursive: true });
// The page is written next to the frames with the font and the script as file addresses, so nothing is left in the repository.
const built = path.join(out, "film.built.html");
writeFileSync(built, readFileSync(path.join(dir, "film.html"), "utf8")
  .replace("FONT_URL", pathToFileURL(path.resolve(dir, "../../public/fonts/PretendardVariable.woff2")).href)
  .replace("FILM_URL", pathToFileURL(path.join(dir, "film.js")).href));
const manifest = JSON.parse(readFileSync(path.join(footage, "manifest.json"), "utf8"));
const browser = await chromium.launch({ args: ["--allow-file-access-from-files"] });
async function open() {
  const page = await (await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 })).newPage();
  page.on("pageerror", (e) => console.log("PAGEERROR", String(e).slice(0, 300)));
  page.on("console", (m) => { if (m.type() === "error") console.log("console:", m.text().slice(0, 300)); });
  await page.goto(pathToFileURL(built).href);
  const info = await page.evaluate(([m, base]) => window.setup(m, base), [manifest, pathToFileURL(footage).href + "/"]);
  return { page, info };
}
if (only) {
  const { page } = await open();
  for (const t of only.split(",").map(Number)) {
    await page.evaluate((t) => window.renderAt(t), t);
    await page.screenshot({ path: path.join(out, `still_${t.toFixed(1).padStart(4, "0")}.jpg`), type: "jpeg", quality: 88 });
  }
} else {
  const started = Date.now();
  let total = 0;
  // Each worker draws every third frame; a frame depends only on its time, so the order does not matter.
  await Promise.all(Array.from({ length: WORKERS }, async (_, worker) => {
    const { page, info } = await open();
    total = Math.round(info.duration * FPS);
    for (let f = worker; f < total; f += WORKERS) {
      await page.evaluate((t) => window.renderAt(t), f / FPS);
      await page.screenshot({ path: path.join(out, `f_${String(f).padStart(5, "0")}.jpg`), type: "jpeg", quality: 95 });
    }
  }));
  console.log("frames:", total, "in", Math.round((Date.now() - started) / 1000) + "s");
}
await browser.close();
