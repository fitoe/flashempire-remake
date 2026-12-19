#!/usr/bin/env node
/**
 * Batch-converts local SWF archives into native VF01 binary containers (.vf)
 * using VectorFilm's Rust CLI (`vectorfilm-cli import-swf` + `export --out *.vf`).
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const CLI = process.env.VECTORFILM_CLI || "c:/Users/imjzq/Projects/vectorfilm/target/release/vectorfilm-cli.exe";
const ARCHIVE_ROOT = "X:/flash-archive";
const PUBLIC_DIR = path.resolve("public");
const WORKS_DIR = path.join(PUBLIC_DIR, "works");
const TMP_DIR = path.join(os.tmpdir(), "vf-swf-convert");

fs.mkdirSync(WORKS_DIR, { recursive: true });
fs.mkdirSync(TMP_DIR, { recursive: true });

// Remove old .vf.json / .vf files for a clean rebuild
for (const f of fs.readdirSync(WORKS_DIR)) {
  if (f.endsWith(".vf.json") || f.endsWith(".vf")) {
    fs.unlinkSync(path.join(WORKS_DIR, f));
  }
}

const sources = [
  { dir: path.join(ARCHIVE_ROOT, "milindhg-flash-animations"), category: "经典动画", label: "Flash 3-6 矢量动画集" },
  { dir: path.join(ARCHIVE_ROOT, "hf-swf-vault"), category: "闪客互动", label: "HF SWF Vault" },
  { dir: path.join(ARCHIVE_ROOT, "flashresurrection-swf"), category: "经典重制", label: "Flash Resurrection" },
];

const walkSwf = (d) => {
  if (!fs.existsSync(d)) return [];
  return fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(d, e.name);
    if (e.isDirectory()) return e.name === ".git" ? [] : walkSwf(full);
    return e.name.toLowerCase().endsWith(".swf") ? [full] : [];
  });
};

const catalog = [];
const seenSlugs = new Set();

for (const src of sources) {
  const files = walkSwf(src.dir);
  for (const file of files) {
    const rawName = path.basename(file, path.extname(file));
    const cleanTitle = rawName.replace(/^\d{14}_/, "").replace(/[_-]+/g, " ").trim() || rawName;
    let slug = rawName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    if (!slug) slug = `work-${catalog.length + 1}`;
    while (seenSlugs.has(slug)) slug += "-2";

    const tmpJson = path.join(TMP_DIR, `${slug}.vf.json`);
    const outVf = path.join(WORKS_DIR, `${slug}.vf`);

    try {
      execFileSync(CLI, ["import-swf", file, "--out", tmpJson], { stdio: "pipe", timeout: 30000 });
      const rawBuf = fs.readFileSync(tmpJson);
      const scene = JSON.parse(rawBuf.toString("utf8"));
      const symbolsCount = Array.isArray(scene.symbols) ? scene.symbols.length : 0;
      const layersCount = Array.isArray(scene.shots)
        ? scene.shots.reduce((acc, s) => acc + (Array.isArray(s.layers) ? s.layers.length : 0), 0)
        : 0;
      if (symbolsCount === 0 && layersCount === 0) continue;

      const fps = Number(scene.fps || 24);
      execFileSync(CLI, ["export", tmpJson, "--out", outVf, "--fps", String(fps)], { stdio: "pipe", timeout: 30000 });

      const vfStat = fs.statSync(outVf);
      // Skip giant binaries (> 2.5 MB) to keep GitHub Pages fast
      if (vfStat.size > 2_500_000) {
        fs.unlinkSync(outVf);
        console.log(`SKIP (>2.5MB): ${cleanTitle}`);
        continue;
      }

      seenSlugs.add(slug);
      const rawKB = Math.round(rawBuf.length / 1024);
      const sizeKB = Math.max(1, Math.round(vfStat.size / 1024));
      catalog.push({
        id: slug,
        title: cleanTitle,
        category: src.category,
        source: src.label,
        format: "VF02",
        file: `works/${slug}.vf`,
        sizeKB,
        rawKB,
        width: scene.canvas?.width || 550,
        height: scene.canvas?.height || 400,
        fps,
        duration: Number((scene.duration || 4).toFixed(2)),
        symbolsCount,
        layersCount,
      });
      console.log(`OK [${src.category}] ${cleanTitle} -> ${slug}.vf (${rawKB}KB -> ${sizeKB}KB VF01, ${symbolsCount} sym, ${layersCount} layers)`);
    } catch (err) {
      const msg = (err.stderr ? err.stderr.toString("utf8") : err.message).trim().split("\n")[0];
      console.log(`ERR ${cleanTitle}: ${msg}`);
    } finally {
      if (fs.existsSync(tmpJson)) fs.unlinkSync(tmpJson);
    }
  }
}

const excluded = new Set(["20120907175708-1226683816amateurhairdresser"]);
const playable = catalog.filter((w) => w.duration >= 1.5 && w.layersCount >= 4 && !excluded.has(w.id));
const catRank = { "经典动画": 0, "闪客互动": 1, "经典重制": 2 };
playable.sort((a, b) => (catRank[a.category] ?? 9) - (catRank[b.category] ?? 9) || b.duration - a.duration);
fs.writeFileSync(
  path.join(PUBLIC_DIR, "catalog.json"),
  JSON.stringify({ generatedAt: new Date().toISOString(), format: "VF02", count: playable.length, works: playable }, null, 2)
);
console.log(`\nWrote public/catalog.json (${playable.length} playable VF02 binary works).`);

// Also keep FlashEmpire historical archive top-500 index
const flashJsonPath = path.join(ARCHIVE_ROOT, "flash-archive-project", "flash.json");
if (fs.existsSync(flashJsonPath)) {
  const raw = JSON.parse(fs.readFileSync(flashJsonPath, "utf8"));
  const feItems = [];
  for (const [sha256, entry] of Object.entries(raw)) {
    const fe = entry?.ref?.flashempire;
    if (!fe || !fe.name) continue;
    feItems.push({
      id: fe.id,
      name: fe.name,
      author: fe.author || "匿名闪客",
      popularity: Number(fe.popularity || 0),
      sizeKB: Math.round((entry.size || 0) / 1024),
      original: entry.original || "",
      sha256: sha256.slice(0, 16),
    });
  }
  feItems.sort((a, b) => b.popularity - a.popularity);
  fs.writeFileSync(
    path.join(PUBLIC_DIR, "flashempire-history.json"),
    JSON.stringify({ totalArchived: feItems.length, license: "CC BY-SA 4.0 (rwv/flash-archive-project)", items: feItems.slice(0, 500) }, null, 2)
  );
  console.log(`Wrote public/flashempire-history.json (top 500 of ${feItems.length} FlashEmpire records).`);
}
