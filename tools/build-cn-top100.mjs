#!/usr/bin/env node
/**
 * Parallel batch converter: selects Top 100 popular Chinese FlashEmpire SWF movies
 * from X:\flash-archive\cn-flash-collection\catalog.json and compiles them into
 * native VF02 binary containers (.vf) using `vectorfilm-cli.exe`.
 */
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const CLI = process.env.VECTORFILM_CLI || "c:/Users/imjzq/Projects/vectorfilm/target/release/vectorfilm-cli.exe";
const COLLECTION_ROOT = "X:/flash-archive/cn-flash-collection";
const PUBLIC_DIR = path.resolve("public");
const WORKS_DIR = path.join(PUBLIC_DIR, "works");
const TMP_DIR = path.join(os.tmpdir(), "vf-cn-top100");
const TARGET_COUNT = Number(process.argv[2] || 100);
const CONCURRENCY = 6;
const MAX_VF_BYTES = 8 * 1024 * 1024; // 8MB max per .vf (Cloudflare limit is 25MB)

fs.mkdirSync(WORKS_DIR, { recursive: true });
fs.mkdirSync(TMP_DIR, { recursive: true });

// Clean previous works so catalog & works/ stay 100% in sync
for (const f of fs.readdirSync(WORKS_DIR)) {
  if (f.endsWith(".vf") || f.endsWith(".vf.json")) {
    fs.unlinkSync(path.join(WORKS_DIR, f));
  }
}

const rawCatalog = JSON.parse(fs.readFileSync(path.join(COLLECTION_ROOT, "catalog.json"), "utf8"));

// Prioritize FlashEmpire works with real titles, sorted by popularity desc
const candidates = rawCatalog
  .filter((item) => item.status === "done" && item.path && item.title)
  .sort((a, b) => {
    const aFe = a.source === "flashempire" ? 0 : 1;
    const bFe = b.source === "flashempire" ? 0 : 1;
    if (aFe !== bFe) return aFe - bFe;
    return Number(b.popularity || 0) - Number(a.popularity || 0);
  });

function inferCategory(item) {
  const t = `${item.title || ""} ${item.category || ""}`.toLowerCase();
  if (/mtv|mv|歌|曲|音乐|唱|摇滚|爱|情|恋/.test(t)) return "MTV";
  if (/游戏|特警|射击|格斗|麻将|棋|牌|打|战|闯关|冒险/.test(t)) return "游戏";
  return "动画";
}

const results = [];
const seenSha = new Set();
let cursor = 0;
let attempted = 0;

async function convertOne(item) {
  const swfPath = path.join(COLLECTION_ROOT, item.path);
  if (!fs.existsSync(swfPath)) return null;
  const slug = `fe_${item.id || item.sha256.slice(0, 8)}_${item.sha256.slice(0, 6)}`;
  const jobDir = path.join(TMP_DIR, slug);
  fs.rmSync(jobDir, { recursive: true, force: true });
  fs.mkdirSync(jobDir, { recursive: true });
  const tmpJson = path.join(jobDir, "scene.vf.json");
  const outVf = path.join(WORKS_DIR, `${slug}.vf`);

  try {
    await execFileAsync(CLI, ["import-swf", swfPath, "--out", tmpJson], {
      timeout: 35000,
      maxBuffer: 16 * 1024 * 1024,
    });
    const rawBuf = fs.readFileSync(tmpJson);
    const scene = JSON.parse(rawBuf.toString("utf8"));
    const symbolsCount = Array.isArray(scene.symbols) ? scene.symbols.length : 0;
    const layersCount = Array.isArray(scene.shots)
      ? scene.shots.reduce((acc, s) => acc + (Array.isArray(s.layers) ? s.layers.length : 0), 0)
      : 0;
    const duration = Number(scene.duration || 0);
    if (duration < 2.0 || layersCount < 2) {
      return null;
    }

    const fps = Math.max(8, Math.min(60, Number(scene.fps || 24)));
    await execFileAsync(CLI, ["export", tmpJson, "--out", outVf, "--fps", String(fps)], {
      timeout: 35000,
      maxBuffer: 16 * 1024 * 1024,
    });

    const vfStat = fs.statSync(outVf);
    if (vfStat.size > MAX_VF_BYTES) {
      fs.unlinkSync(outVf);
      console.log(`SKIP (>${(MAX_VF_BYTES / 1e6).toFixed(0)}MB: ${(vfStat.size / 1e6).toFixed(1)}MB): ${item.title}`);
      return null;
    }

    const rawKB = Math.round(rawBuf.length / 1024);
    const sizeKB = Math.max(1, Math.round(vfStat.size / 1024));
    const entry = {
      id: slug,
      rank: item.rankPopular || null,
      title: String(item.title).trim(),
      author: String(item.author || "匿名闪客").trim(),
      year: item.year && item.year !== "unknown" ? String(item.year) : "",
      popularity: Number(item.popularity || 0),
      category: inferCategory(item),
      source: item.source === "flashempire" ? "闪客帝国" : (item.category || "闪吧"),
      format: "VF02",
      file: `works/${slug}.vf`,
      sizeKB,
      rawKB,
      width: scene.canvas?.width || 550,
      height: scene.canvas?.height || 400,
      fps,
      duration: Number(duration.toFixed(2)),
      symbolsCount,
      layersCount,
    };
    console.log(`OK [${results.length + 1}/${TARGET_COUNT}] #${item.rankPopular || "-"} ${entry.title} (${entry.author}) -> ${sizeKB}KB VF02 (${entry.duration}s, ${layersCount}L)`);
    return entry;
  } catch (err) {
    const msg = (err.stderr ? String(err.stderr) : err.message).trim().split("\n")[0];
    console.log(`ERR ${item.title}: ${msg.slice(0, 100)}`);
    if (fs.existsSync(outVf)) fs.unlinkSync(outVf);
    return null;
  } finally {
    fs.rmSync(jobDir, { recursive: true, force: true });
  }
}

async function worker() {
  while (results.length < TARGET_COUNT && cursor < candidates.length) {
    const idx = cursor++;
    const item = candidates[idx];
    if (!item || seenSha.has(item.sha256)) continue;
    seenSha.add(item.sha256);
    attempted++;
    const converted = await convertOne(item);
    if (converted) {
      if (results.length < TARGET_COUNT) {
        results.push(converted);
      } else {
        // Delete extra file if another worker just hit TARGET_COUNT
        const extraPath = path.join(PUBLIC_DIR, converted.file);
        if (fs.existsSync(extraPath)) fs.unlinkSync(extraPath);
      }
    }
  }
}

console.log(`Starting parallel conversion (target: ${TARGET_COUNT}, concurrency: ${CONCURRENCY})...`);
await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

// Sort final 100 by popularity desc
results.sort((a, b) => b.popularity - a.popularity);
fs.writeFileSync(
  path.join(PUBLIC_DIR, "catalog.json"),
  JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      format: "VF02",
      count: results.length,
      works: results,
    },
    null,
    2
  )
);
const totalMB = (results.reduce((s, w) => s + w.sizeKB, 0) / 1024).toFixed(2);
console.log(`\nDone! Converted ${results.length} films (attempted ${attempted}), total ${totalMB} MB VF02.`);
