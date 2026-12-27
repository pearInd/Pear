#!/usr/bin/env node
/* =============================================================================
   PEAR · How accurate is "estimate from a photo"? Before vs after, on real photos.
   -----------------------------------------------------------------------------
   node scripts/eval-body-estimate.mjs <folder> [--before-ref=origin/main] [--samples=3]

   <folder> holds the photos and a labels.csv:  file,height,weight,gender
     me-front.jpg,178,74,men
     dana-mirror.jpg,165,58,women
   (height in cm, weight in kg - the real numbers; gender "men" / "women" or empty)

   Each photo is estimated by the code at --before-ref (the live one) and by this checkout,
   twice each: with NO height typed (the photo alone) and WITH the real height typed (what a
   shopper who types their height gets). It prints, per version: how many photos got numbers,
   the average height error, and the average weight error in both cases.
   Needs GEMINI_API_KEY in the environment or the .env. Costs a few cents of model calls.
   Photos are read locally and sent to the model only; nothing is saved.
   ============================================================================= */
import "dotenv/config";
import { readFileSync, writeFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const folder = args.find((a) => !a.startsWith("--"));
const opt = (k, d) => (args.find((a) => a.startsWith(`--${k}=`)) || "").split("=")[1] || d;
if (!folder) { console.error("usage: node scripts/eval-body-estimate.mjs <folder> [--before-ref=origin/main]"); process.exit(1); }
const KEY = process.env.GEMINI_API_KEY || "";
if (!KEY) { console.error("GEMINI_API_KEY is not set"); process.exit(1); }

const rows = readFileSync(path.join(folder, "labels.csv"), "utf8").trim().split(/\r?\n/).slice(1)
  .map((l) => l.split(",").map((x) => x.trim())).filter((r) => r[0])
  .map(([file, h, w, g]) => ({ file, height: Number(h), weight: Number(w), gender: g === "men" || g === "women" ? g : null }));

/* The "before" code: the live file at --before-ref, written beside the real one so its own import resolves. */
const beforeRef = opt("before-ref", "origin/main");
const beforePath = path.join(REPO, "lib", ".body-estimate.before.tmp.js");
writeFileSync(beforePath, execFileSync("git", ["-C", REPO, "show", `${beforeRef}:lib/body-estimate.js`], { encoding: "utf8" }));
const versions = {
  before: await import(beforePath),
  after: await import(path.join(REPO, "lib", "body-estimate.js")),
};
const samples = Number(opt("samples", "0")) || undefined;

const mime = (f) => (/\.png$/i.test(f) ? "image/png" : /\.webp$/i.test(f) ? "image/webp" : "image/jpeg");
const results = { before: [], after: [] };
try {
  for (const row of rows) {
    const image = { mimeType: mime(row.file), base64: readFileSync(path.join(folder, row.file)).toString("base64") };
    for (const [name, mod] of Object.entries(versions)) {
      const base = { image, height: null, weight: null, chest: null, waist: null, legs: null, gender: row.gender };
      const alone = await mod.estimateBodyFromPhoto(base, KEY, fetch, samples ? { samples } : undefined);
      const typed = await mod.estimateBodyFromPhoto({ ...base, height: row.height }, KEY, fetch, samples ? { samples } : undefined);
      results[name].push({ row, alone, typed });
      console.log(`${name.padEnd(6)} ${row.file.padEnd(28)} real ${row.height}cm ${row.weight}kg | photo alone: ${
        alone.ok ? `${alone.height}cm ${alone.weight}kg` : alone.reason} | height typed: ${typed.ok ? `${typed.weight}kg` : typed.reason}`);
    }
  }
} finally { rmSync(beforePath, { force: true }); }

const mean = (xs) => (xs.length ? (xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(1) : "-");
console.log("\n                      filled  height err  weight err (photo alone)  weight err (height typed)");
for (const name of ["before", "after"]) {
  const r = results[name];
  const alone = r.filter((x) => x.alone.ok), typed = r.filter((x) => x.typed.ok);
  console.log(`${name.padEnd(22)}${`${alone.length}/${r.length}`.padEnd(8)}${(mean(alone.map((x) => Math.abs(x.alone.height - x.row.height))) + " cm").padEnd(12)}${
    (mean(alone.map((x) => Math.abs(x.alone.weight - x.row.weight))) + " kg").padEnd(26)}${mean(typed.map((x) => Math.abs(x.typed.weight - x.row.weight)))} kg (${typed.length}/${r.length})`);
}
