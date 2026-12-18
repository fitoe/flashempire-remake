#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { convertSwfToVectorFilm } from "./swf-to-vf.mjs";

const ARCHIVE_ROOT = "X:/flash-archive";
const PUBLIC_DIR = path.resolve("public");
const WORKS_DIR = path.join(PUBLIC_DIR, "works");

fs.mkdirSync(WORKS_DIR, { recursive: true });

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

    try {
      const buf = fs.readFileSync(file);
      const { project, stats } = convertSwfToVectorFilm(buf, cleanTitle, { maxFrames: 240 });
      if (stats.symbolsCount === 0 || stats.layersCount === 0) continue;
      const jsonStr = JSON.stringify(project);
      if (jsonStr.length > 1_800_000) {
        console.log(`SKIP (>1.8MB: ${(jsonStr.length / 1e6).toFixed(2)}MB): ${cleanTitle}`);
        continue;
      }
      seenSlugs.add(slug);
      const outFile = `${slug}.vf.json`;
      fs.writeFileSync(path.join(WORKS_DIR, outFile), jsonStr);
      catalog.push({
        id: slug,
        title: cleanTitle,
        category: src.category,
        source: src.label,
        file: `works/${outFile}`,
        sizeKB: Math.round(jsonStr.length / 1024),
        ...stats,
      });
      console.log(`OK [${src.category}] ${cleanTitle} -> ${outFile} (${stats.symbolsCount} sym, ${stats.layersCount} layers, ${Math.round(jsonStr.length / 1024)}KB)`);
    } catch (err) {
      console.log(`ERR ${cleanTitle}: ${err.message}`);
    }
  }
}

// Sort by richness (layers + symbols) so best visual pieces appear first
catalog.sort((a, b) => (b.layersCount + b.symbolsCount) - (a.layersCount + a.symbolsCount));
fs.writeFileSync(path.join(PUBLIC_DIR, "catalog.json"), JSON.stringify({ generatedAt: new Date().toISOString(), count: catalog.length, works: catalog }, null, 2));
console.log(`\nWrote public/catalog.json (${catalog.length} converted works).`);

// Also build FlashEmpire historical archive top-500 index (CC BY-SA 4.0 from rwv/flash-archive-project)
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
  const top500 = feItems.slice(0, 500);
  fs.writeFileSync(
    path.join(PUBLIC_DIR, "flashempire-history.json"),
    JSON.stringify({ totalArchived: feItems.length, license: "CC BY-SA 4.0 (rwv/flash-archive-project)", items: top500 }, null, 2)
  );
  console.log(`Wrote public/flashempire-history.json (top 500 of ${feItems.length} FlashEmpire records).`);
}
