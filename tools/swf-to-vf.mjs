#!/usr/bin/env node
/**
 * SWF -> VectorFilm (vectorfilm.scene/v0) Pure-Vector Converter
 * Parses FWS (uncompressed) and CWS (zlib) SWF files:
 *   - Stage dimensions, FPS, FrameCount, SetBackgroundColor (Tag 9)
 *   - DefineShape / DefineShape2 / DefineShape3 / DefineShape4 (Tags 2, 22, 32, 83)
 *   - PlaceObject / PlaceObject2 / PlaceObject3 (Tags 4, 26, 70)
 *   - RemoveObject / RemoveObject2 (Tags 5, 28)
 *   - ShowFrame (Tag 1)
 * Emits native VectorFilm JSON playable directly in VectorFilmPlayer (60fps Canvas).
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

class BitReader {
  constructor(buf, offset = 0) {
    this.buf = buf;
    this.bytePos = offset;
    this.bitPos = 0; // 0..7 in current byte
  }
  align() {
    if (this.bitPos !== 0) {
      this.bytePos++;
      this.bitPos = 0;
    }
  }
  readUB(n) {
    let val = 0;
    for (let i = 0; i < n; i++) {
      if (this.bytePos >= this.buf.length) return val;
      const bit = (this.buf[this.bytePos] >> (7 - this.bitPos)) & 1;
      val = (val * 2) + bit;
      this.bitPos++;
      if (this.bitPos === 8) {
        this.bitPos = 0;
        this.bytePos++;
      }
    }
    return val;
  }
  readSB(n) {
    if (n === 0) return 0;
    const u = this.readUB(n);
    const signBit = Math.pow(2, n - 1);
    return u >= signBit ? u - Math.pow(2, n) : u;
  }
  readFB(n) {
    return this.readSB(n) / 65536;
  }
  readUI8() {
    this.align();
    if (this.bytePos >= this.buf.length) return 0;
    return this.buf[this.bytePos++];
  }
  readUI16() {
    this.align();
    if (this.bytePos + 2 > this.buf.length) return 0;
    const v = this.buf.readUInt16LE(this.bytePos);
    this.bytePos += 2;
    return v;
  }
  readUI32() {
    this.align();
    if (this.bytePos + 4 > this.buf.length) return 0;
    const v = this.buf.readUInt32LE(this.bytePos);
    this.bytePos += 4;
    return v;
  }
  readRect() {
    this.align();
    const nbits = this.readUB(5);
    const xmin = this.readSB(nbits);
    const xmax = this.readSB(nbits);
    const ymin = this.readSB(nbits);
    const ymax = this.readSB(nbits);
    this.align();
    return { xmin, xmax, ymin, ymax };
  }
  readMatrix() {
    this.align();
    let sx = 1, sy = 1, r0 = 0, r1 = 0, tx = 0, ty = 0;
    if (this.readUB(1)) {
      const n = this.readUB(5);
      sx = this.readFB(n);
      sy = this.readFB(n);
    }
    if (this.readUB(1)) {
      const n = this.readUB(5);
      r0 = this.readFB(n);
      r1 = this.readFB(n);
    }
    const n = this.readUB(5);
    tx = this.readSB(n) / 20;
    ty = this.readSB(n) / 20;
    this.align();
    return { sx, sy, r0, r1, tx, ty };
  }
  readRGB() {
    const r = this.readUI8();
    const g = this.readUI8();
    const b = this.readUI8();
    return [r, g, b, 255];
  }
  readRGBA() {
    const r = this.readUI8();
    const g = this.readUI8();
    const b = this.readUI8();
    const a = this.readUI8();
    return [r, g, b, a];
  }
  readCxform(withAlpha) {
    this.align();
    const hasAdd = this.readUB(1);
    const hasMul = this.readUB(1);
    const nbits = this.readUB(4);
    let rMul = 256, gMul = 256, bMul = 256, aMul = 256;
    if (hasMul) {
      rMul = this.readSB(nbits);
      gMul = this.readSB(nbits);
      bMul = this.readSB(nbits);
      if (withAlpha) aMul = this.readSB(nbits);
    }
    if (hasAdd) {
      this.readSB(nbits);
      this.readSB(nbits);
      this.readSB(nbits);
      if (withAlpha) this.readSB(nbits);
    }
    this.align();
    return { alpha: Math.max(0, Math.min(1, aMul / 256)) };
  }
}

function readFillStyleArray(br, shapeVersion) {
  let count = br.readUI8();
  if (count === 0xff && shapeVersion >= 2) {
    count = br.readUI16();
  }
  const styles = [];
  for (let i = 0; i < count; i++) {
    const type = br.readUI8();
    if (type === 0x00) {
      const color = shapeVersion >= 3 ? br.readRGBA() : br.readRGB();
      styles.push({ kind: "solid", color });
    } else if (type === 0x10 || type === 0x12 || type === 0x13) {
      const m = br.readMatrix();
      br.align();
      const spreadInterp = br.readUI8();
      const numStops = spreadInterp & 0x0f;
      const stops = [];
      for (let j = 0; j < numStops; j++) {
        const ratio = br.readUI8() / 255;
        const color = shapeVersion >= 3 ? br.readRGBA() : br.readRGB();
        stops.push({ offset: Number(ratio.toFixed(3)), color });
      }
      if (type === 0x13) br.readUI16(); // focalPoint
      if (type === 0x10) {
        styles.push({
          kind: "linear_gradient",
          start: [m.tx - 819.2 * m.sx, m.ty],
          end: [m.tx + 819.2 * m.sx, m.ty],
          stops: stops.length >= 2 ? stops : undefined,
          color_start: stops[0]?.color || [255, 255, 255, 255],
          color_end: stops[stops.length - 1]?.color || [0, 0, 0, 255],
        });
      } else {
        styles.push({
          kind: "radial_gradient",
          center: [m.tx, m.ty],
          radius: Math.max(10, Math.abs(819.2 * Math.max(Math.abs(m.sx), Math.abs(m.sy)))),
          stops: stops.length >= 2 ? stops : undefined,
          color_start: stops[0]?.color || [255, 255, 255, 255],
          color_end: stops[stops.length - 1]?.color || [0, 0, 0, 255],
        });
      }
    } else if (type === 0x40 || type === 0x41 || type === 0x42 || type === 0x43) {
      br.readUI16(); // bitmapId
      br.readMatrix();
      styles.push({ kind: "solid", color: [180, 180, 195, 220] });
    } else {
      styles.push({ kind: "solid", color: [200, 200, 200, 255] });
    }
  }
  return styles;
}

function readLineStyleArray(br, shapeVersion) {
  let count = br.readUI8();
  if (count === 0xff && shapeVersion >= 2) {
    count = br.readUI16();
  }
  const styles = [];
  for (let i = 0; i < count; i++) {
    const widthTwips = br.readUI16();
    if (shapeVersion === 4) {
      const flags1 = br.readUI8();
      const flags2 = br.readUI8();
      const joinStyle = (flags1 >> 4) & 0x03;
      const hasFillFlag = (flags2 >> 3) & 0x01;
      if (joinStyle === 2) br.readUI16(); // miterLimitFactor
      if (hasFillFlag) {
        const subFills = readFillStyleArray(br, 4);
        styles.push({
          width: Math.max(0.5, widthTwips / 20),
          color: subFills[0]?.color || [30, 30, 30, 255],
        });
      } else {
        styles.push({ width: Math.max(0.5, widthTwips / 20), color: br.readRGBA() });
      }
    } else {
      const color = shapeVersion >= 3 ? br.readRGBA() : br.readRGB();
      styles.push({ width: Math.max(0.5, widthTwips / 20), color });
    }
  }
  return styles;
}

function fmt(n) {
  return Number(n.toFixed(1));
}

function chainEdgesToSvgD(edges) {
  if (!edges.length) return "";
  // Build adjacency map by start point key
  const byStart = new Map();
  const key = (x, y) => `${Math.round(x * 2)},${Math.round(y * 2)}`;
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i];
    const k = key(e.x0, e.y0);
    if (!byStart.has(k)) byStart.set(k, []);
    byStart.get(k).push(i);
  }
  const used = new Uint8Array(edges.length);
  const parts = [];
  for (let i = 0; i < edges.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    let cur = edges[i];
    const startX = cur.x0, startY = cur.y0;
    let seg = `M${fmt(cur.x0)} ${fmt(cur.y0)}`;
    const appendEdge = (e) => {
      if (e.isCurve) {
        seg += ` Q${fmt(e.cx)} ${fmt(e.cy)} ${fmt(e.x1)} ${fmt(e.y1)}`;
      } else {
        seg += ` L${fmt(e.x1)} ${fmt(e.y1)}`;
      }
    };
    appendEdge(cur);
    let safety = 0;
    while (safety++ < 4000) {
      const nextList = byStart.get(key(cur.x1, cur.y1));
      if (!nextList) break;
      let nextIdx = -1;
      for (const idx of nextList) {
        if (!used[idx]) {
          nextIdx = idx;
          break;
        }
      }
      if (nextIdx === -1) break;
      used[nextIdx] = 1;
      cur = edges[nextIdx];
      appendEdge(cur);
      if (Math.abs(cur.x1 - startX) < 0.25 && Math.abs(cur.y1 - startY) < 0.25) {
        seg += " Z";
        break;
      }
    }
    parts.push(seg);
  }
  return parts.join(" ");
}

function parseDefineShape(payload, shapeVersion) {
  const br = new BitReader(payload, 0);
  const shapeId = br.readUI16();
  const bounds = br.readRect();
  if (shapeVersion === 4) {
    br.readRect(); // edgeBounds
    br.readUI8();  // flags
  }
  let fillStyles = readFillStyleArray(br, shapeVersion);
  let lineStyles = readLineStyleArray(br, shapeVersion);
  br.align();
  let numFillBits = br.readUB(4);
  let numLineBits = br.readUB(4);

  let fillStyle0 = 0;
  let fillStyle1 = 0;
  let lineStyle = 0;
  let curX = 0;
  let curY = 0;

  // Group edges per style layer
  const layers = [];
  let fillBuckets = new Map();
  let lineBuckets = new Map();

  const flushBuckets = () => {
    for (const [fIdx, edges] of fillBuckets.entries()) {
      const style = fillStyles[fIdx - 1];
      if (!style || !edges.length) continue;
      const d = chainEdgesToSvgD(edges);
      if (d) layers.push({ d, fill: style });
    }
    for (const [lIdx, edges] of lineBuckets.entries()) {
      const style = lineStyles[lIdx - 1];
      if (!style || !edges.length) continue;
      const d = chainEdgesToSvgD(edges);
      if (d) layers.push({ d, stroke: style });
    }
    fillBuckets = new Map();
    lineBuckets = new Map();
  };

  let guard = 0;
  while (br.bytePos < payload.length && guard++ < 60000) {
    const typeFlag = br.readUB(1);
    if (typeFlag === 0) {
      const stateNewStyles = br.readUB(1);
      const stateLineStyle = br.readUB(1);
      const stateFillStyle1 = br.readUB(1);
      const stateFillStyle0 = br.readUB(1);
      const stateMoveTo = br.readUB(1);
      if (
        stateNewStyles === 0 &&
        stateLineStyle === 0 &&
        stateFillStyle1 === 0 &&
        stateFillStyle0 === 0 &&
        stateMoveTo === 0
      ) {
        break; // EndShapeRecord
      }
      if (stateMoveTo) {
        const moveBits = br.readUB(5);
        curX = br.readSB(moveBits) / 20;
        curY = br.readSB(moveBits) / 20;
      }
      if (stateFillStyle0) fillStyle0 = br.readUB(numFillBits);
      if (stateFillStyle1) fillStyle1 = br.readUB(numFillBits);
      if (stateLineStyle) lineStyle = br.readUB(numLineBits);
      if (stateNewStyles && shapeVersion >= 2) {
        flushBuckets();
        fillStyles = readFillStyleArray(br, shapeVersion);
        lineStyles = readLineStyleArray(br, shapeVersion);
        br.align();
        numFillBits = br.readUB(4);
        numLineBits = br.readUB(4);
        fillStyle0 = 0;
        fillStyle1 = 0;
        lineStyle = 0;
      }
    } else {
      const straightFlag = br.readUB(1);
      const numBits = br.readUB(4) + 2;
      const x0 = curX;
      const y0 = curY;
      let edge;
      if (straightFlag) {
        const generalLine = br.readUB(1);
        let dx = 0, dy = 0;
        if (generalLine) {
          dx = br.readSB(numBits) / 20;
          dy = br.readSB(numBits) / 20;
        } else {
          const vertFlag = br.readUB(1);
          if (vertFlag) dy = br.readSB(numBits) / 20;
          else dx = br.readSB(numBits) / 20;
        }
        curX += dx;
        curY += dy;
        edge = { isCurve: false, x0, y0, x1: curX, y1: curY };
      } else {
        const cx = curX + br.readSB(numBits) / 20;
        const cy = curY + br.readSB(numBits) / 20;
        const x1 = cx + br.readSB(numBits) / 20;
        const y1 = cy + br.readSB(numBits) / 20;
        curX = x1;
        curY = y1;
        edge = { isCurve: true, x0, y0, cx, cy, x1, y1 };
      }
      if (fillStyle1 > 0) {
        if (!fillBuckets.has(fillStyle1)) fillBuckets.set(fillStyle1, []);
        fillBuckets.get(fillStyle1).push(edge);
      }
      if (fillStyle0 > 0) {
        // Reverse edge for left fill
        const rev = edge.isCurve
          ? { isCurve: true, x0: edge.x1, y0: edge.y1, cx: edge.cx, cy: edge.cy, x1: edge.x0, y1: edge.y0 }
          : { isCurve: false, x0: edge.x1, y0: edge.y1, x1: edge.x0, y1: edge.y0 };
        if (!fillBuckets.has(fillStyle0)) fillBuckets.set(fillStyle0, []);
        fillBuckets.get(fillStyle0).push(rev);
      }
      if (lineStyle > 0) {
        if (!lineBuckets.has(lineStyle)) lineBuckets.set(lineStyle, []);
        lineBuckets.get(lineStyle).push(edge);
      }
    }
  }
  flushBuckets();
  return { shapeId, bounds, shapes: layers };
}

function matrixToTransform(m, opacity = 1) {
  const sx = Math.hypot(m.sx, m.r0) || 1;
  const det = m.sx * m.sy - m.r0 * m.r1;
  const sy = (det < 0 ? -1 : 1) * (Math.hypot(m.r1, m.sy) || 1);
  const rot = (Math.atan2(m.r0, m.sx) * 180) / Math.PI;
  return {
    position: [fmt(m.tx), fmt(m.ty)],
    scale: [Number(sx.toFixed(3)), Number(sy.toFixed(3))],
    rotation: Number(rot.toFixed(2)),
    opacity: Number(opacity.toFixed(3)),
  };
}

export function convertSwfToVectorFilm(swfBuffer, name = "swf-film", opts = {}) {
  const maxFrames = opts.maxFrames || 180;
  const sig = swfBuffer.slice(0, 3).toString("ascii");
  if (sig !== "FWS" && sig !== "CWS") {
    throw new Error(`Unsupported SWF signature: ${sig}`);
  }
  const version = swfBuffer[3];
  const body = sig === "CWS" ? zlib.inflateSync(swfBuffer.slice(8)) : swfBuffer.slice(8);
  const br = new BitReader(body, 0);
  const rect = br.readRect();
  const width = Math.max(160, Math.round((rect.xmax - rect.xmin) / 20));
  const height = Math.max(120, Math.round((rect.ymax - rect.ymin) / 20));
  const fpsRaw = br.readUI16();
  const fps = Math.max(1, Math.min(60, Math.round(fpsRaw / 256) || 12));
  const declaredFrames = Math.max(1, br.readUI16());

  let bgColor = [255, 255, 255, 255];
  const shapesMap = new Map(); // charId -> { shapes: [...] }
  const displayList = new Map(); // depth -> { charId, matrix, opacity, startFrame }
  const timelineInstances = []; // { charId, depth, startFrame, endFrame, keyframes: [...] }

  let frameIndex = 0;

  while (br.bytePos + 2 <= body.length && frameIndex < maxFrames) {
    const tagCodeAndLen = br.readUI16();
    const tagCode = tagCodeAndLen >> 6;
    let tagLen = tagCodeAndLen & 0x3f;
    if (tagLen === 0x3f) tagLen = br.readUI32();
    const tagStart = br.bytePos;
    const tagEnd = Math.min(body.length, tagStart + tagLen);
    const payload = body.subarray(tagStart, tagEnd);
    br.bytePos = tagEnd;
    br.bitPos = 0;

    if (tagCode === 0) break; // End
    try {
      if (tagCode === 9 && payload.length >= 3) {
        bgColor = [payload[0], payload[1], payload[2], 255];
      } else if (tagCode === 2 || tagCode === 22 || tagCode === 32 || tagCode === 83) {
        const sv = tagCode === 2 ? 1 : tagCode === 22 ? 2 : tagCode === 32 ? 3 : 4;
        const parsed = parseDefineShape(payload, sv);
        if (parsed.shapes.length) shapesMap.set(parsed.shapeId, parsed);
      } else if (tagCode === 4) {
        // PlaceObject
        const pbr = new BitReader(payload, 0);
        const charId = pbr.readUI16();
        const depth = pbr.readUI16();
        const matrix = pbr.readMatrix();
        const inst = {
          charId,
          depth,
          startFrame: frameIndex,
          endFrame: null,
          frames: new Map([[frameIndex, matrixToTransform(matrix, 1)]]),
        };
        if (displayList.has(depth)) {
          displayList.get(depth).endFrame = frameIndex;
        }
        displayList.set(depth, inst);
        timelineInstances.push(inst);
      } else if (tagCode === 26 || tagCode === 70) {
        // PlaceObject2 / PlaceObject3
        const pbr = new BitReader(payload, 0);
        const flags = pbr.readUI8();
        if (tagCode === 70) pbr.readUI8(); // flags2
        const hasMove = !!(flags & 0x01);
        const hasChar = !!(flags & 0x02);
        const hasMatrix = !!(flags & 0x04);
        const hasCxform = !!(flags & 0x08);
        const depth = pbr.readUI16();
        const charId = hasChar ? pbr.readUI16() : null;
        const matrix = hasMatrix ? pbr.readMatrix() : null;
        const cx = hasCxform ? pbr.readCxform(true) : null;

        const existing = displayList.get(depth);
        if (hasMove && !hasChar && existing) {
          const prevTf = [...existing.frames.values()].pop();
          const nextTf = matrix
            ? matrixToTransform(matrix, cx ? cx.alpha : prevTf.opacity)
            : { ...prevTf, opacity: cx ? cx.alpha : prevTf.opacity };
          existing.frames.set(frameIndex, nextTf);
        } else if (charId !== null) {
          if (existing) existing.endFrame = frameIndex;
          const tf = matrix
            ? matrixToTransform(matrix, cx ? cx.alpha : 1)
            : { position: [0, 0], scale: [1, 1], rotation: 0, opacity: cx ? cx.alpha : 1 };
          const inst = {
            charId,
            depth,
            startFrame: frameIndex,
            endFrame: null,
            frames: new Map([[frameIndex, tf]]),
          };
          displayList.set(depth, inst);
          timelineInstances.push(inst);
        }
      } else if (tagCode === 5 || tagCode === 28) {
        const pbr = new BitReader(payload, 0);
        if (tagCode === 5) pbr.readUI16(); // charId
        const depth = pbr.readUI16();
        if (displayList.has(depth)) {
          displayList.get(depth).endFrame = frameIndex;
          displayList.delete(depth);
        }
      } else if (tagCode === 1) {
        frameIndex++;
      }
    } catch {
      // Skip malformed individual tag gracefully
    }
  }

  const totalFrames = Math.max(1, frameIndex);
  for (const inst of displayList.values()) {
    if (inst.endFrame === null) inst.endFrame = totalFrames;
  }

  // Convert defined shapes into VectorFilm Symbols
  const usedCharIds = new Set();
  const layers = [];
  timelineInstances.sort((a, b) => a.depth - b.depth || a.startFrame - b.startFrame);

  for (let i = 0; i < timelineInstances.length; i++) {
    const inst = timelineInstances[i];
    if (!shapesMap.has(inst.charId)) continue;
    usedCharIds.add(inst.charId);
    const startT = Number((inst.startFrame / fps).toFixed(3));
    const endT = Number(((inst.endFrame ?? totalFrames) / fps).toFixed(3));
    if (endT <= startT) continue;

    const frameEntries = [...inst.frames.entries()].sort((a, b) => a[0] - b[0]);
    let transform;
    if (frameEntries.length === 1) {
      transform = frameEntries[0][1];
    } else {
      transform = {
        position: { keyframes: frameEntries.map(([f, tf]) => [Number((f / fps).toFixed(3)), tf.position]) },
        scale: { keyframes: frameEntries.map(([f, tf]) => [Number((f / fps).toFixed(3)), tf.scale]) },
        rotation: { keyframes: frameEntries.map(([f, tf]) => [Number((f / fps).toFixed(3)), tf.rotation]) },
        opacity: { keyframes: frameEntries.map(([f, tf]) => [Number((f / fps).toFixed(3)), tf.opacity]) },
      };
    }

    layers.push({
      id: `d${inst.depth}_c${inst.charId}_${i}`,
      symbol_instance: { symbol: `swf_shape_${inst.charId}` },
      transform,
      visibility: { from: startT, to: endT },
    });
  }

  // Fallback: if SWF has shapes but no root timeline PlaceObject (e.g. sprite-only), display top shapes
  if (layers.length === 0 && shapesMap.size > 0) {
    let idx = 0;
    for (const [charId] of shapesMap.entries()) {
      usedCharIds.add(charId);
      layers.push({
        id: `fallback_shape_${charId}`,
        symbol_instance: { symbol: `swf_shape_${charId}` },
        transform: { position: [0, 0], scale: [1, 1], rotation: 0, opacity: 1 },
        visibility: { from: 0, to: 4 },
      });
      if (++idx >= 40) break;
    }
  }

  const symbols = [];
  for (const charId of usedCharIds) {
    const def = shapesMap.get(charId);
    if (!def) continue;
    symbols.push({
      id: `swf_shape_${charId}`,
      duration: 1.0,
      layers: def.shapes.slice(0, 80).map((sh, idx) => ({
        id: `s${charId}_${idx}`,
        vector_shape: {
          d: sh.d,
          ...(sh.fill ? { fill: sh.fill } : {}),
          ...(sh.stroke ? { stroke: sh.stroke } : {}),
        },
        transform: { position: [0, 0], scale: [1, 1], rotation: 0, opacity: 1 },
      })),
    });
  }

  const duration = Math.max(2.0, Number((totalFrames / fps).toFixed(2)));
  return {
    project: {
      schema: "vectorfilm.scene/v0",
      project: name,
      duration,
      canvas: {
        width,
        height,
        background: bgColor,
      },
      symbols,
      shots: [
        {
          id: "swf-main-timeline",
          start: 0,
          duration,
          background: bgColor,
          layers,
        },
      ],
    },
    stats: {
      swfVersion: version,
      compression: sig,
      width,
      height,
      fps,
      declaredFrames,
      convertedFrames: totalFrames,
      duration,
      symbolsCount: symbols.length,
      layersCount: layers.length,
    },
  };
}

// CLI mode
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"))) {
  const inputDir = process.argv[2];
  const outputDir = process.argv[3];
  if (!inputDir || !outputDir) {
    console.error("Usage: node swf-to-vf.mjs <inputSwfDir> <outputDir>");
    process.exit(1);
  }
  fs.mkdirSync(outputDir, { recursive: true });
  const walk = (d) =>
    fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
      const full = path.join(d, e.name);
      if (e.isDirectory()) return e.name === ".git" ? [] : walk(full);
      return e.name.toLowerCase().endsWith(".swf") ? [full] : [];
    });

  const swfFiles = walk(inputDir);
  const catalog = [];
  for (const file of swfFiles) {
    const base = path.basename(file, path.extname(file));
    const slug = base
      .toLowerCase()
      .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, "-")
      .replace(/^-|-$/g, "") || `swf-${catalog.length + 1}`;
    try {
      const buf = fs.readFileSync(file);
      const { project, stats } = convertSwfToVectorFilm(buf, base, { maxFrames: 240 });
      if (stats.symbolsCount === 0) continue;
      const jsonStr = JSON.stringify(project);
      // Skip oversized scenes > 2.5MB to keep GitHub Pages fast & lightweight
      if (jsonStr.length > 2_500_000) {
        console.log(`SKIP (too large ${(jsonStr.length / 1e6).toFixed(1)}MB): ${base}`);
        continue;
      }
      const outFile = `${slug}.vf.json`;
      fs.writeFileSync(path.join(outputDir, outFile), jsonStr);
      catalog.push({
        id: slug,
        title: base,
        file: `works/${outFile}`,
        source: path.basename(path.dirname(file)),
        sizeKB: Math.round(jsonStr.length / 1024),
        ...stats,
      });
      console.log(`OK: ${base} -> ${outFile} (${stats.symbolsCount} symbols, ${stats.layersCount} layers, ${Math.round(jsonStr.length / 1024)}KB)`);
    } catch (err) {
      console.log(`ERR: ${base}: ${err.message}`);
    }
  }
  console.log(`\nConverted ${catalog.length} / ${swfFiles.length} SWF files.`);
}
