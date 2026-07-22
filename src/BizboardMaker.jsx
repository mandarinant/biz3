import { useState, useRef, useEffect, useCallback } from "react";

/* ──────────────────────────────────────────────
   톡비즈보드 배너 메이커 v6 — Bizboard Studio
   · 완화형 좌/우측형: 오브젝트+텍스트 그룹 항상 가로 중앙정렬
   · 오브젝트영역 가이드박스 자체를 드래그로 이동 가능
   · 레이아웃/유형 전환 시 배치 자동 재적용
   · 로고: 누끼 후 유효영역(트림) 기준 최소높이 적용 + 바운딩박스 편집
────────────────────────────────────────────── */

const C = {
  paper: "#F8F9FD", card: "#FFFFFF", ink: "#1F1F1F", sub: "#6A8EB3",
  line: "#DCE4FB", pass: "#2C3D8F", fail: "#D64545", warn: "#B07B2E", kakao: "#FEE500",
  primary: "#5A8FFA", primaryDark: "#2C3D8F", primaryTint: "#EEF2FF", primarySoft: "#F2F5FF",
  zoneText: "#1F4E8C", zoneObj: "#2C7A4B", zoneLogo: "#7A4FA3",
};
const W = 1029, H = 258, MARGIN = 48, MAX_KB = 300;
const AREA_W = 315;
const RELAX_MAX_W = 438;
const BOX_W = 315, BOX_H = 186, BOX_R = 14;
const THUMB_W = 315, THUMB_H = 258;
const GAP_NORMAL = 50;
const MAX_OBJECTS = 10;
const SUB_COLORS_RELAXED = ["#555555", "#777777"];
const FALLBACK = "'Pretendard Variable', Pretendard, -apple-system, 'Apple SD Gothic Neo', 'Noto Sans KR', sans-serif";

/* ── 최근 30일 작업 히스토리 (IndexedDB) ── */
const HISTORY_DB = "bizboard-studio-history-v1";
const HISTORY_STORE = "works";
const HISTORY_DAYS = 30;
const openHistoryDB = () => new Promise((resolve, reject) => {
  const req = indexedDB.open(HISTORY_DB, 1);
  req.onupgradeneeded = () => {
    const db = req.result;
    if (!db.objectStoreNames.contains(HISTORY_STORE)) {
      const store = db.createObjectStore(HISTORY_STORE, { keyPath: "id" });
      store.createIndex("updatedAt", "updatedAt");
    }
  };
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});
const historyTx = async (mode, fn) => {
  const db = await openHistoryDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(HISTORY_STORE, mode);
    const store = tx.objectStore(HISTORY_STORE);
    let result;
    try { result = fn(store); } catch (e) { db.close(); reject(e); return; }
    tx.oncomplete = () => { db.close(); resolve(result); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  });
};
const listHistoryRecords = async () => {
  const db = await openHistoryDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(HISTORY_STORE, "readwrite");
    const store = tx.objectStore(HISTORY_STORE);
    const req = store.getAll();
    req.onsuccess = () => {
      const cutoff = Date.now() - HISTORY_DAYS * 24 * 60 * 60 * 1000;
      const all = req.result || [];
      all.filter((x) => x.updatedAt < cutoff).forEach((x) => store.delete(x.id));
      resolve(all.filter((x) => x.updatedAt >= cutoff).sort((a, b) => b.updatedAt - a.updatedAt));
    };
    req.onerror = () => reject(req.error);
    tx.oncomplete = () => db.close();
  });
};

const FONT_SOURCES = [
  { family: "PretendardWeb", weight: "700", url: "https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/woff2/Pretendard-Bold.woff2" },
  { family: "PretendardWeb", weight: "400", url: "https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/woff2/Pretendard-Regular.woff2" },
  { family: "SpoqaWeb", weight: "700", url: "https://cdn.jsdelivr.net/npm/spoqa-han-sans@3.3.0/dist/woff2/SpoqaHanSansNeo-Bold.woff2" },
  { family: "SpoqaWeb", weight: "400", url: "https://cdn.jsdelivr.net/npm/spoqa-han-sans@3.3.0/dist/woff2/SpoqaHanSansNeo-Regular.woff2" },
];

const fileToImage = (file) =>
  new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => {
      const img = new Image();
      img.onload = () => res(img);
      img.onerror = () => rej(new Error("이미지 로드 실패"));
      img.src = r.result;
    };
    r.onerror = () => rej(new Error("파일 읽기 실패"));
    r.readAsDataURL(file);
  });
const loadImg = (src) =>
  new Promise((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = () => rej(new Error("이미지 로드 실패"));
    i.src = src;
  });

/* 텍스트 측정 전용 오프스크린 컨텍스트 */
const measureCtx = typeof document !== "undefined" ? document.createElement("canvas").getContext("2d") : null;

function parseRuns(text, useAccent) {
  const parts = String(text).split("*");
  const runs = [];
  parts.forEach((p, i) => { if (p) runs.push({ text: p, accent: useAccent && i % 2 === 1 }); });
  return runs;
}
function measureRuns(ctx, runs, font) {
  ctx.font = font;
  return runs.reduce((a, r) => a + ctx.measureText(r.text).width, 0);
}
function drawRuns(ctx, runs, x, y, font, baseColor, accentColor) {
  ctx.font = font;
  ctx.textBaseline = "top";
  let cx = x;
  for (const r of runs) {
    ctx.fillStyle = r.accent ? accentColor : baseColor;
    ctx.fillText(r.text, cx, y);
    cx += ctx.measureText(r.text).width;
  }
}
function roundRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function textW(text, size, weight) {
  if (!text || !text.trim() || !measureCtx) return 0;
  const runs = parseRuns(text, true);
  measureCtx.font = weight + " " + size + "px " + FALLBACK;
  return runs.reduce((a, r) => a + measureCtx.measureText(r.text).width, 0);
}
function relaxedTextWidths(s) {
  if (s.relaxedLayout === "center") {
    return {
      L: Math.max(textW(s.mainTextL, s.mainSize, "700"), textW(s.subTextL, s.subSize, "400")),
      R: Math.max(textW(s.mainTextR, s.mainSize, "700"), textW(s.subTextR, s.subSize, "400")),
    };
  }
  return { main: Math.max(textW(s.mainText, s.mainSize, "700"), textW(s.subText, s.subSize, "400")) };
}
/* 완화형 오브젝트 최대 허용 폭: 배너 안전영역(933px)에서 간격·현재 텍스트 폭을 뺀 나머지, 상한 RELAX_MAX_W */
function relaxedMaxObjWidth(s) {
  const gap = s.gap;
  const avail = W - MARGIN * 2;
  const tw = relaxedTextWidths(s);
  let maxW;
  if (s.relaxedLayout === "center") {
    maxW = avail - (tw.L ? gap : 0) - tw.L - (tw.R ? gap : 0) - tw.R;
  } else {
    maxW = avail - gap - tw.main;
  }
  return Math.max(40, Math.min(RELAX_MAX_W, maxW));
}

/* 자동 누끼 */
async function autoCutout(img) {
  const w = img.naturalWidth, h = img.naturalHeight;
  const cv = document.createElement("canvas");
  cv.width = w; cv.height = h;
  const ctx = cv.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(img, 0, 0);
  const id = ctx.getImageData(0, 0, w, h);
  const d = id.data;
  let transparent = 0;
  for (let i = 3; i < d.length; i += 4) { if (d[i] < 12) transparent++; }
  if (transparent / (w * h) > 0.005) return { img, applied: false, ok: true };
  const corner = (x, y) => { const i = (y * w + x) * 4; return [d[i], d[i + 1], d[i + 2]]; };
  const refs = [corner(0, 0), corner(w - 1, 0), corner(0, h - 1), corner(w - 1, h - 1)];
  const TOL = 38;
  const isBg = (i) => refs.some((r) =>
    Math.abs(d[i] - r[0]) <= TOL && Math.abs(d[i + 1] - r[1]) <= TOL && Math.abs(d[i + 2] - r[2]) <= TOL);
  const visited = new Uint8Array(w * h);
  const stack = [];
  for (let x = 0; x < w; x++) { stack.push(x); stack.push((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { stack.push(y * w); stack.push(y * w + w - 1); }
  let removed = 0;
  while (stack.length) {
    const p = stack.pop();
    if (visited[p]) continue;
    visited[p] = 1;
    const i = p * 4;
    if (!isBg(i)) continue;
    d[i + 3] = 0; removed++;
    const x = p % w, y = (p / w) | 0;
    if (x > 0) stack.push(p - 1);
    if (x < w - 1) stack.push(p + 1);
    if (y > 0) stack.push(p - w);
    if (y < h - 1) stack.push(p + w);
  }
  if (removed / (w * h) < 0.02) return { img, applied: false, ok: false };
  ctx.putImageData(id, 0, 0);
  return { img: await loadImg(cv.toDataURL("image/png")), applied: true, ok: true };
}

/* 투명 여백을 잘라내 실제 유효 영역만 남긴 이미지 반환 */
async function trimTransparent(img) {
  const w = img.naturalWidth, h = img.naturalHeight;
  const cv = document.createElement("canvas");
  cv.width = w; cv.height = h;
  const ctx = cv.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(img, 0, 0);
  const data = ctx.getImageData(0, 0, w, h).data;
  let minX = w, maxX = -1, minY = h, maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] > 12) {
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return img; /* 완전 투명 — 원본 유지 */
  if (minX === 0 && minY === 0 && maxX === w - 1 && maxY === h - 1) return img; /* 여백 없음 */
  const bw = maxX - minX + 1, bh = maxY - minY + 1;
  const cv2 = document.createElement("canvas");
  cv2.width = bw; cv2.height = bh;
  cv2.getContext("2d").drawImage(cv, minX, minY, bw, bh, 0, 0, bw, bh);
  return loadImg(cv2.toDataURL("image/png"));
}

function makeThumbCanvas(img, crop) {
  const cv = document.createElement("canvas");
  cv.width = THUMB_W; cv.height = THUMB_H;
  const ctx = cv.getContext("2d");
  const bs = Math.max(THUMB_W / img.naturalWidth, THUMB_H / img.naturalHeight);
  const s = bs * crop.zoom;
  const dw = img.naturalWidth * s, dh = img.naturalHeight * s;
  let dx = (THUMB_W - dw) / 2 + crop.panX;
  let dy = (THUMB_H - dh) / 2 + crop.panY;
  dx = Math.min(0, Math.max(THUMB_W - dw, dx));
  dy = Math.min(0, Math.max(THUMB_H - dh, dy));
  ctx.drawImage(img, dx, dy, dw, dh);
  return cv;
}

/* ── 엔티티(오브젝트/로고) 공통 기하 ── */
function entDims(o) {
  const ratio = o.img.naturalWidth / o.img.naturalHeight;
  const h = o.h, w = h * ratio;
  const rad = (o.rot * Math.PI) / 180;
  const bw = Math.abs(w * Math.cos(rad)) + Math.abs(h * Math.sin(rad));
  const bh = Math.abs(w * Math.sin(rad)) + Math.abs(h * Math.cos(rad));
  return { w, h, bw, bh };
}
function unionBBoxRaw(objs) {
  if (!objs || !objs.length) return null;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const o of objs) {
    const d = entDims(o);
    minX = Math.min(minX, o.cx - d.bw / 2);
    maxX = Math.max(maxX, o.cx + d.bw / 2);
    minY = Math.min(minY, o.cy - d.bh / 2);
    maxY = Math.max(maxY, o.cy + d.bh / 2);
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}
/* 일반형: 고정 315 영역 클램프 */
function clampToZone(o, zone) {
  let d = entDims(o);
  if (d.bw > zone.w || d.bh > zone.h) {
    const f = Math.min(zone.w / d.bw, zone.h / d.bh);
    o.h = Math.max(8, o.h * f * 0.999);
    d = entDims(o);
  }
  o.cx = Math.min(zone.x + zone.w - d.bw / 2, Math.max(zone.x + d.bw / 2, o.cx));
  o.cy = Math.min(zone.y + zone.h - d.bh / 2, Math.max(zone.y + d.bh / 2, o.cy));
  return o;
}
/* ── 완화형: 개별 오브젝트 크기/위치를 계산된 작업영역(zone)에 자유롭게 클램프 ── */
function toLocal(o, px, py) {
  const rad = (-o.rot * Math.PI) / 180;
  const dx = px - o.cx, dy = py - o.cy;
  return { x: dx * Math.cos(rad) - dy * Math.sin(rad), y: dx * Math.sin(rad) + dy * Math.cos(rad) };
}
function hitTest(o, px, py) {
  const d = entDims(o);
  const l = toLocal(o, px, py);
  return Math.abs(l.x) <= d.w / 2 && Math.abs(l.y) <= d.h / 2;
}
const ROT_OFFSET = 26, HANDLE_R = 11;
function handleMode(o, px, py) {
  const d = entDims(o);
  const l = toLocal(o, px, py);
  const rx = 0, ry = -d.h / 2 - ROT_OFFSET;
  if (Math.hypot(l.x - rx, l.y - ry) <= HANDLE_R + 3) return "rotate";
  const corners = [[-d.w / 2, -d.h / 2], [d.w / 2, -d.h / 2], [d.w / 2, d.h / 2], [-d.w / 2, d.h / 2]];
  for (const [cx2, cy2] of corners) {
    if (Math.abs(l.x - cx2) <= HANDLE_R && Math.abs(l.y - cy2) <= HANDLE_R) return "scale";
  }
  if (Math.abs(l.x) <= d.w / 2 && Math.abs(l.y) <= d.h / 2) return "move";
  return null;
}
function pointInRect(r, px, py) {
  return r && px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h;
}

/* ── 영역(존) 계산 ── */
function computeZones(s) {
  const z = { text: [], obj: null, logo: null, logoAlt: null, objDelta: { dx: 0, dy: 0 } };
  const gap = s.type === "normal" ? GAP_NORMAL : s.gap;

  if (s.type === "normal") {
    if (s.normalSub === "thumbbox") {
      z.obj = { x: W - MARGIN - BOX_W, y: Math.round((H - BOX_H) / 2), w: BOX_W, h: BOX_H, round: BOX_R };
      z.logo = { x: z.obj.x + BOX_W - 8 - 120, y: z.obj.y + 8, w: 120, h: 46, minH: 20 };
      z.text.push({ x: MARGIN, y: 0, w: z.obj.x - gap - MARGIN, h: H });
    } else {
      z.obj = { x: W - MARGIN - AREA_W, y: 0, w: AREA_W, h: H };
      z.logo = s.logoPos === "left"
        ? { x: z.obj.x + 10, y: 10, w: 170, h: 45, minH: 20 }
        : { x: (W - MARGIN) - 10 - 170, y: 10, w: 170, h: 45, minH: 20 };
      z.text.push({ x: MARGIN, y: 0, w: z.obj.x - gap - MARGIN, h: H });
    }
    return z;
  }

  /* ── 완화형: 오브젝트 영역은 텍스트 폭·간격·48px 여백을 고려해 계산된
        "고정 작업공간"(최대 438px)이며, 오브젝트는 그 안에서 자유롭게 이동/배치된다.
        영역 자체는 그룹(오브젝트영역+텍스트) 중앙정렬 기준으로 위치가 정해지고,
        groupOffsetX로 좌우 미세 이동(드래그)도 가능하다. ── */
  const zoneW = relaxedMaxObjWidth(s);
  const zoneH = H;
  const tw = relaxedTextWidths(s);
  const avail = W - MARGIN * 2;

  let autoZoneX, autoTextX;
  if (s.relaxedLayout === "left") {
    const groupW = zoneW + gap + tw.main;
    autoZoneX = MARGIN + Math.max(0, (avail - groupW) / 2);
    autoTextX = autoZoneX + zoneW + gap;
  } else if (s.relaxedLayout === "right") {
    const groupW = tw.main + gap + zoneW;
    autoTextX = MARGIN + Math.max(0, (avail - groupW) / 2);
    autoZoneX = autoTextX + tw.main + gap;
  } else {
    const groupW = tw.L + (tw.L ? gap : 0) + zoneW + (tw.R ? gap : 0) + tw.R;
    autoTextX = MARGIN + Math.max(0, (avail - groupW) / 2);
    autoZoneX = autoTextX + tw.L + (tw.L ? gap : 0);
  }

  let zoneX = autoZoneX + (s.groupOffsetX || 0);
  zoneX = Math.min(W - MARGIN - zoneW, Math.max(MARGIN, zoneX));

  z.obj = { x: zoneX, y: 0, w: zoneW, h: zoneH, dynamic: true, maxW: RELAX_MAX_W };

  if (s.relaxedLayout === "left") {
    const tx = zoneX + zoneW + gap;
    z.text = [{ x: tx, y: 0, w: Math.max(0, W - MARGIN - tx), h: H }];
  } else if (s.relaxedLayout === "right") {
    z.text = [{ x: MARGIN, y: 0, w: Math.max(0, zoneX - gap - MARGIN), h: H }];
  } else {
    z.text = [
      { x: MARGIN, y: 0, w: Math.max(0, zoneX - gap - MARGIN), h: H },
      { x: zoneX + zoneW + gap, y: 0, w: Math.max(0, W - MARGIN - (zoneX + zoneW + gap)), h: H },
    ];
  }

  const lw = 200, lh = 40, ly = 16, lminH = 20;
  if (s.relaxedLayout === "center") {
    z.logo = { x: MARGIN, y: ly, w: lw, h: lh, minH: lminH, side: "left" };
    z.logoAlt = { x: W - MARGIN - lw, y: ly, w: lw, h: lh, minH: lminH, side: "right" };
  } else {
    const lx = s.logoPos === "left" ? MARGIN : W - MARGIN - lw;
    z.logo = { x: lx, y: ly, w: lw, h: lh, minH: lminH };
  }

  return z;
}
function logoZoneFor(s, zones) {
  if (s.type === "relaxed" && s.relaxedLayout === "center") return s.logoPos === "left" ? zones.logo : zones.logoAlt;
  return zones.logo;
}

/* ── 메인 렌더러 ── */
function drawBanner(canvas, s, fonts, opts) {
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, W, H);
  const issues = [];
  const metrics = {};
  const preview = opts && opts.preview;
  const zones = computeZones(s);
  const delta = zones.objDelta;

  const famFor = () => (fonts.web ? (s.type === "normal" ? "SpoqaWeb, " : "PretendardWeb, ") + FALLBACK : FALLBACK);
  const mainSize = s.type === "normal" ? 48 : s.mainSize;
  const subSize = s.type === "normal" ? 39 : s.subSize;
  const lineGap = s.type === "normal" ? 18 : s.lineGap;
  const mainColor = s.type === "normal" ? "#4C4C4C" : s.mainColor;
  const subColor = s.type === "normal" ? "#777777" : s.subColor;
  const useAccent = s.type === "relaxed";
  const mainFont = "700 " + mainSize + "px " + famFor();
  const subFont = "400 " + subSize + "px " + famFor();

  const blockDims = (mainText, subText) => {
    const mRuns = parseRuns(mainText || "", useAccent);
    const sRuns = parseRuns(subText || "", useAccent);
    const mW = mRuns.length ? measureRuns(ctx, mRuns, mainFont) : 0;
    const sW = sRuns.length ? measureRuns(ctx, sRuns, subFont) : 0;
    const lines = [];
    if (mRuns.length) lines.push({ runs: mRuns, font: mainFont, size: mainSize, color: mainColor });
    if (sRuns.length) lines.push({ runs: sRuns, font: subFont, size: subSize, color: subColor });
    const hgt = lines.reduce((a, l) => a + l.size, 0) + Math.max(0, lines.length - 1) * lineGap;
    return { lines, w: Math.ceil(Math.max(mW, sW)), h: hgt };
  };
  const drawBlock = (block, zone, align) => {
    let y = Math.round((H - block.h) / 2);
    for (const l of block.lines) {
      const lw = measureRuns(ctx, l.runs, l.font);
      let lx = zone.x;
      if (align === "center") lx = zone.x + (zone.w - lw) / 2;
      else if (align === "right") lx = zone.x + zone.w - lw;
      drawRuns(ctx, l.runs, lx, y, l.font, l.color, s.accentColor);
      y += l.size + lineGap;
    }
  };
  const drawEntity = (o, dx, dy) => {
    const d = entDims(o);
    ctx.save();
    ctx.translate(o.cx + dx, o.cy + dy);
    ctx.rotate((o.rot * Math.PI) / 180);
    ctx.drawImage(o.img, -d.w / 2, -d.h / 2, d.w, d.h);
    ctx.restore();
  };

  /* ── 오브젝트 ── */
  if (s.type === "normal" && s.normalSub === "thumbbox") {
    const bz = zones.obj;
    if (s.thumbImg) {
      const thumb = makeThumbCanvas(s.thumbImg, s.crop);
      ctx.save();
      roundRectPath(ctx, bz.x, bz.y, bz.w, bz.h, BOX_R);
      ctx.clip();
      ctx.drawImage(thumb, 0, (THUMB_H - BOX_H) / 2, BOX_W, BOX_H, bz.x, bz.y, BOX_W, BOX_H);
      ctx.restore();
    } else if (preview) {
      ctx.save();
      ctx.strokeStyle = "#B9BCC6"; ctx.setLineDash([8, 6]); ctx.lineWidth = 2;
      roundRectPath(ctx, bz.x + 1, bz.y + 1, bz.w - 2, bz.h - 2, BOX_R);
      ctx.stroke();
      ctx.fillStyle = "#B9BCC6"; ctx.font = "600 18px " + FALLBACK;
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText("썸네일 315×186", bz.x + bz.w / 2, bz.y + bz.h / 2);
      ctx.restore(); ctx.textAlign = "left";
    }
  } else {
    for (let i = s.objects.length - 1; i >= 0; i--) drawEntity(s.objects[i], 0, 0);
    if (s.objects.length === 0 && preview) {
      const oz = zones.obj;
      ctx.save();
      ctx.fillStyle = "#B9BCC6"; ctx.font = "600 17px " + FALLBACK;
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText("오브젝트를 추가하고 배치하세요", oz.x + oz.w / 2, H / 2);
      ctx.restore(); ctx.textAlign = "left";
    }
  }

  /* ── 텍스트 ── */
  if (s.type === "relaxed" && s.relaxedLayout === "center") {
    const L = blockDims(s.mainTextL, s.subTextL);
    const R = blockDims(s.mainTextR, s.subTextR);
    metrics.textW = Math.round(L.w + R.w);
    if (L.lines.length && zones.text[0]) {
      if (L.w > zones.text[0].w + 1) issues.push({ level: "fail", msg: "좌측 카피가 텍스트 영역을 " + Math.round(L.w - zones.text[0].w) + "px 초과" });
      drawBlock(L, zones.text[0], s.textAlign);
    }
    if (R.lines.length && zones.text[1]) {
      if (R.w > zones.text[1].w + 1) issues.push({ level: "fail", msg: "우측 카피가 텍스트 영역을 " + Math.round(R.w - zones.text[1].w) + "px 초과" });
      drawBlock(R, zones.text[1], s.textAlign);
    }
    if (!L.lines.length && !R.lines.length) issues.push({ level: "warn", msg: "카피를 입력하세요" });
  } else {
    const tz = zones.text[0];
    const b = blockDims(s.mainText, s.subText);
    metrics.textW = b.w;
    if (b.lines.length && tz) {
      if (b.w > tz.w + 1) issues.push({ level: "fail", msg: "카피가 텍스트 영역(" + Math.round(tz.w) + "px)을 " + Math.round(b.w - tz.w) + "px 초과" });
      if (s.type === "normal") {
        if (s.mainText.trim() && s.mainText.trim() === s.subText.trim()) issues.push({ level: "fail", msg: "메인·서브카피 동일 문구 — 가이드 위반" });
        if (b.w > 0 && b.w < 290) issues.push({ level: "warn", msg: "가장 긴 카피 폭 " + b.w + "px — 최소 290px 권장" });
      }
      drawBlock(b, tz, s.type === "relaxed" ? s.textAlign : "left");
    } else if (!b.lines.length) issues.push({ level: "warn", msg: "카피를 입력하세요" });
  }

  /* ── 로고 (독립 엔티티, delta 없음) ── */
  if (s.logo) drawEntity(s.logo, 0, 0);

  /* ── 가이드 오버레이 ── */
  if (opts && opts.guides) {
    ctx.save();
    ctx.fillStyle = "rgba(198,58,47,0.07)";
    ctx.fillRect(0, 0, MARGIN, H);
    ctx.fillRect(W - MARGIN, 0, MARGIN, H);
    ctx.strokeStyle = "rgba(198,58,47,0.5)";
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(MARGIN, 0.5, W - MARGIN * 2, H - 1);
    const zoneRect = (r, color, label, round, thick) => {
      if (!r || r.w <= 0) return;
      ctx.strokeStyle = color;
      ctx.setLineDash(thick ? [] : [5, 4]);
      ctx.lineWidth = thick ? 2.5 : 1.5;
      if (round) { roundRectPath(ctx, r.x, r.y, r.w, r.h, round); ctx.stroke(); }
      else ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1);
      ctx.setLineDash([]);
      ctx.font = "700 12px " + FALLBACK;
      ctx.fillStyle = color;
      ctx.textBaseline = "top";
      ctx.fillText(label, r.x + 4, Math.max(2, r.y + 3));
    };
    const zoneSelected = opts.selection && opts.selection.kind === "zone";
    zones.text.forEach((t, i) => zoneRect(t, C.zoneText, zones.text.length > 1 ? "텍스트영역 " + (i + 1) : "텍스트영역"));
    if (zones.obj) {
      const label = zones.obj.dynamic ? "오브젝트영역 " + Math.round(zones.obj.w) + "px (텍스트 반영, 최대 " + RELAX_MAX_W + ")" : "오브젝트영역";
      zoneRect(zones.obj, zoneSelected ? C.kakao : C.zoneObj, label, zones.obj.round, zoneSelected);
    }
    /* 완화형: 실제 배치된 오브젝트들의 경계를 보여주는 보조 박스(위치·크기 변경을 실시간 반영, 계산에는 영향 없음) */
    if (s.type === "relaxed" && s.objects && s.objects.length > 0) {
      const cbb = unionBBoxRaw(s.objects);
      if (cbb && cbb.w > 0 && cbb.h > 0) {
        ctx.save();
        ctx.strokeStyle = "rgba(44,122,75,0.85)";
        ctx.setLineDash([2, 3]);
        ctx.lineWidth = 1;
        ctx.strokeRect(cbb.x + 0.5, cbb.y + 0.5, cbb.w - 1, cbb.h - 1);
        ctx.restore();
      }
    }
    if (zones.logo) zoneRect(zones.logo, C.zoneLogo, zones.logoAlt ? "로고영역(좌)" : "로고영역");
    if (zones.logoAlt) zoneRect(zones.logoAlt, C.zoneLogo, "로고영역(우)");
    ctx.restore();
  }

  /* ── 선택 바운딩박스 + 핸들 ── */
  const sel = opts && opts.selection;
  if (sel && (sel.kind === "object" || sel.kind === "logo")) {
    const o = sel.kind === "logo" ? s.logo : s.objects.find((x) => x.id === sel.id);
    if (o) {
      const dx = 0, dy = 0;
      const d = entDims(o);
      ctx.save();
      ctx.translate(o.cx + dx, o.cy + dy);
      ctx.rotate((o.rot * Math.PI) / 180);
      ctx.strokeStyle = C.kakao;
      ctx.lineWidth = 2;
      ctx.strokeRect(-d.w / 2, -d.h / 2, d.w, d.h);
      ctx.beginPath();
      ctx.moveTo(0, -d.h / 2);
      ctx.lineTo(0, -d.h / 2 - ROT_OFFSET + 8);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, -d.h / 2 - ROT_OFFSET, 8, 0, Math.PI * 2);
      ctx.fillStyle = "#fff"; ctx.fill(); ctx.stroke();
      const corners = [[-d.w / 2, -d.h / 2], [d.w / 2, -d.h / 2], [d.w / 2, d.h / 2], [-d.w / 2, d.h / 2]];
      for (const [hx, hy] of corners) {
        ctx.fillStyle = "#fff";
        ctx.fillRect(hx - 6, hy - 6, 12, 12);
        ctx.strokeRect(hx - 6, hy - 6, 12, 12);
      }
      ctx.restore();
    }
  }
  return { issues, metrics, zones };
}

/* ── UI 조각 ── */
function Field({ label, children, hint }) {
  return (
    <div style={{ marginBottom: 13 }}>
      <label style={{ fontSize: 12, fontWeight: 700, color: C.sub, display: "block", marginBottom: 5 }}>{label}</label>
      {children}
      {hint && <div style={{ fontSize: 11, color: C.sub, marginTop: 4, lineHeight: 1.5 }}>{hint}</div>}
    </div>
  );
}
const inputStyle = {
  width: "100%", boxSizing: "border-box", border: "1px solid " + C.line, borderRadius: 10,
  padding: "9px 11px", fontSize: 13.5, background: "#FFFFFF", color: C.ink,
};
function TextInput({ value, onChange }) {
  return <input value={value} onChange={(e) => onChange(e.target.value)} style={inputStyle} />;
}
function NumSlider({ min, max, value, onChange, unit, step }) {
  const [txt, setTxt] = useState(String(Math.round(value * 10) / 10));
  useEffect(() => setTxt(String(Math.round(value * 10) / 10)), [value]);
  const commit = (v) => {
    const n = parseFloat(v);
    if (!isNaN(n)) onChange(Math.min(max, Math.max(min, n)));
    else setTxt(String(value));
  };
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
      <input type="range" min={min} max={max} step={step || 1} value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))} style={{ flex: 1 }} />
      <input value={txt}
        onChange={(e) => setTxt(e.target.value)}
        onBlur={(e) => commit(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") commit(e.target.value); }}
        style={{ width: 56, boxSizing: "border-box", border: "1px solid " + C.line, borderRadius: 6, padding: "5px 6px", fontSize: 13, textAlign: "right", background: "#fff" }} />
      <span style={{ fontSize: 12, color: C.sub, minWidth: 20 }}>{unit || "px"}</span>
    </div>
  );
}
function SegRow({ options, value, onChange }) {
  return (
    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
      {options.map((o) => (
        <button key={o.v} onClick={() => onChange(o.v)}
          style={{
            padding: "7px 14px", borderRadius: 999, fontSize: 12.5, cursor: "pointer",
            border: value === o.v ? "1.5px solid " + C.primary : "1.5px solid " + C.line,
            background: value === o.v ? C.primary : "#FFFFFF",
            fontWeight: value === o.v ? 700 : 500, color: value === o.v ? "#FFFFFF" : C.sub,
            transition: "background 0.15s, border-color 0.15s, color 0.15s",
          }}>
          {o.label}
        </button>
      ))}
    </div>
  );
}
function ColorSwatch({ colors, value, onChange }) {
  return (
    <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
      {colors.map((c) => (
        <button key={c} onClick={() => onChange(c)} title={c}
          style={{
            width: 30, height: 30, borderRadius: 8, background: c, cursor: "pointer",
            border: value === c ? "3px solid " + C.kakao : "2px solid #fff",
            outline: value === c ? "2px solid " + C.ink : "1px solid " + C.line,
          }} aria-label={"색상 " + c} />
      ))}
      <span style={{ fontSize: 12, color: C.sub }}>{value}</span>
    </div>
  );
}
function ColorPicker({ value, onChange }) {
  const [hexInput, setHexInput] = useState(value);
  useEffect(() => setHexInput(value), [value]);
  const applyHex = (v) => {
    let hx = v.trim();
    if (!hx.startsWith("#")) hx = "#" + hx;
    if (/^#[0-9a-fA-F]{6}$/.test(hx)) onChange(hx.toUpperCase());
  };
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
      <input type="color" value={value} onChange={(e) => onChange(e.target.value.toUpperCase())}
        style={{ width: 40, height: 32, border: "1px solid " + C.line, borderRadius: 6, padding: 2, background: "#fff", cursor: "pointer" }} />
      <input value={hexInput}
        onChange={(e) => { setHexInput(e.target.value); applyHex(e.target.value); }}
        onBlur={(e) => applyHex(e.target.value)}
        style={{ ...inputStyle, width: 96, fontFamily: "monospace" }} placeholder="#FF5A2E" />
      <span style={{ width: 20, height: 20, borderRadius: 4, background: value, border: "1px solid " + C.line }} />
    </div>
  );
}
function UploadBox({ label, onFile, multiple, accept }) {
  const boxRef = useRef(null);
  const inputRef = useRef(null);
  const [over, setOver] = useState(false);
  const [pasted, setPasted] = useState(false);
  const [focused, setFocused] = useState(false);
  const handlePaste = (e) => {
    const items = e.clipboardData && e.clipboardData.items;
    if (!items) return;
    let found = false;
    for (const it of items) {
      if (it.type && it.type.startsWith("image/")) {
        const file = it.getAsFile();
        if (file) {
          found = true;
          onFile(file);
          if (!multiple) break;
        }
      }
    }
    if (found) {
      e.preventDefault();
      setPasted(true);
      setTimeout(() => setPasted(false), 900);
    }
  };
  return (
    <div>
      <div
        ref={boxRef}
        onClick={() => boxRef.current && boxRef.current.focus()}
        onDoubleClick={() => inputRef.current && inputRef.current.click()}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault(); setOver(false);
          const files = [...e.dataTransfer.files];
          if (multiple) files.forEach((f) => onFile(f)); else onFile(files[0]);
        }}
        onPaste={handlePaste}
        role="button" tabIndex={0}
        style={{
          border: "1.5px " + (focused ? "solid " + C.primary : "dashed " + (pasted ? C.primary : over ? C.primary : C.line)),
          borderRadius: 16,
          padding: "16px 10px", textAlign: "center", cursor: "pointer",
          background: pasted ? "#EEF3FA" : over ? "#EEF3FA" : focused ? "#F3F3F3" : "#F8F9FD", fontSize: 12.5, color: C.sub,
          outline: "none", transition: "background 0.15s, border-color 0.15s",
        }}>
        {pasted ? "붙여넣기 완료" : focused ? "선택됨 — Ctrl+V(⌘V)로 붙여넣기 가능" : "더블클릭·드래그로 첨부, 또는 클릭 후 Ctrl+V(⌘V) — " + label}
      </div>
      <input ref={inputRef} type="file" accept={accept || "image/*"} multiple={!!multiple} style={{ display: "none" }}
        onChange={(e) => { [...e.target.files].forEach((f, i) => { if (multiple || i === 0) onFile(f); }); e.target.value = ""; }} />
    </div>
  );
}
function ThumbCropEditor({ img, crop, onChange }) {
  const cvRef = useRef(null);
  const dragRef = useRef(null);
  useEffect(() => {
    const cv = cvRef.current;
    if (!cv || !img) return;
    const ctx = cv.getContext("2d");
    ctx.clearRect(0, 0, THUMB_W, THUMB_H);
    ctx.drawImage(makeThumbCanvas(img, crop), 0, 0);
    const by = (THUMB_H - BOX_H) / 2;
    ctx.save();
    ctx.fillStyle = "rgba(34,36,46,0.45)";
    ctx.beginPath();
    ctx.rect(0, 0, THUMB_W, THUMB_H);
    roundRectPath(ctx, 0, by, BOX_W, BOX_H, BOX_R);
    ctx.fill("evenodd");
    ctx.strokeStyle = C.kakao; ctx.lineWidth = 2;
    roundRectPath(ctx, 1, by + 1, BOX_W - 2, BOX_H - 2, BOX_R);
    ctx.stroke();
    ctx.restore();
  }, [img, crop]);
  const scaleOf = (cv) => THUMB_W / cv.getBoundingClientRect().width;
  const onDown = (e) => {
    e.preventDefault();
    const pt = e.touches ? e.touches[0] : e;
    dragRef.current = { x: pt.clientX, y: pt.clientY, panX: crop.panX, panY: crop.panY };
  };
  const onMove = (e) => {
    if (!dragRef.current) return;
    const pt = e.touches ? e.touches[0] : e;
    const sc = scaleOf(cvRef.current);
    onChange({ ...crop, panX: dragRef.current.panX + (pt.clientX - dragRef.current.x) * sc, panY: dragRef.current.panY + (pt.clientY - dragRef.current.y) * sc });
  };
  const onUp = () => { dragRef.current = null; };
  if (!img) return null;
  return (
    <div>
      <div style={{ borderRadius: 8, overflow: "hidden", border: "1px solid " + C.line, lineHeight: 0, touchAction: "none", cursor: "grab" }}>
        <canvas ref={cvRef} width={THUMB_W} height={THUMB_H}
          style={{ width: "100%", height: "auto", display: "block" }}
          onMouseDown={onDown} onMouseMove={onMove} onMouseUp={onUp} onMouseLeave={onUp}
          onTouchStart={onDown} onTouchMove={onMove} onTouchEnd={onUp} />
      </div>
      <div style={{ fontSize: 11, color: C.sub, margin: "6px 0 8px" }}>드래그 이동 · 노란 박스 = 실노출(315×186) · 내보내기는 315×258</div>
      <NumSlider min={100} max={300} value={Math.round(crop.zoom * 100)} unit="%"
        onChange={(v) => onChange({ ...crop, zoom: v / 100 })} />
    </div>
  );
}
function FriendTabPreview({ bannerUrl }) {
  const row = (nameW, msgW) => (
    <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "9px 16px" }}>
      <div style={{ width: 42, height: 42, borderRadius: 15, background: "#E5E3DC", flexShrink: 0 }} />
      <div style={{ flex: 1 }}>
        <div style={{ width: nameW, height: 11, borderRadius: 6, background: "#E0DED7", marginBottom: 6 }} />
        <div style={{ width: msgW, height: 8, borderRadius: 5, background: "#ECEAE3" }} />
      </div>
    </div>
  );
  return (
    <div style={{
      width: "100%", maxWidth: 330, margin: "0 auto", background: "#FFFFFF", borderRadius: 26,
      border: "1px solid " + C.line, boxShadow: "0 10px 30px rgba(34,36,46,0.12)", overflow: "hidden",
    }}>
      <div style={{ display: "flex", justifyContent: "space-between", padding: "10px 20px 2px", fontSize: 11, fontWeight: 700, color: "#333" }}>
        <span>9:41</span><span>●●●</span>
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 16px 8px" }}>
        <span style={{ fontSize: 18, fontWeight: 800, color: "#191919" }}>친구</span>
        <div style={{ display: "flex", gap: 12 }}>
          {[0, 1, 2].map((i) => <span key={i} style={{ width: 15, height: 15, borderRadius: "50%", background: "#D8D6CF", display: "inline-block" }} />)}
        </div>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "8px 16px 12px", borderBottom: "1px solid #F1EFE9" }}>
        <div style={{ width: 50, height: 50, borderRadius: 19, background: "#DAD8D0" }} />
        <div>
          <div style={{ width: 82, height: 12, borderRadius: 6, background: "#DCDAD3", marginBottom: 6 }} />
          <div style={{ width: 124, height: 8, borderRadius: 5, background: "#ECEAE3" }} />
        </div>
      </div>
      <div style={{ padding: "10px 12px" }}>
        <div style={{ borderRadius: 10, overflow: "hidden", background: "#FFFFFF", border: "1px solid #F0EEE8" }}>
          {bannerUrl
            ? <img src={bannerUrl} alt="비즈보드 미리보기" style={{ width: "100%", display: "block", background: "#FFFFFF" }} />
            : <div style={{ aspectRatio: "1029/258", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12, color: C.sub }}>배너 미리보기</div>}
        </div>
      </div>
      <div style={{ padding: "0 0 14px" }}>
        <div style={{ fontSize: 11, color: "#9A988F", padding: "4px 16px 2px" }}>친구 128</div>
        {row(92, 146)}{row(68, 118)}{row(106, 88)}{row(80, 136)}
      </div>
    </div>
  );
}

let OBJ_ID = 1;

export default function BizboardMaker() {
  const [type, setType] = useState("normal");
  const [normalSub, setNormalSub] = useState("nukki");
  const [relaxedLayout, setRelaxedLayout] = useState("right");

  const [mainText, setMainText] = useState("일이삼사오육칠팔구십일이삼");
  const [subText, setSubText] = useState("일이삼사오육칠팔구십일이삼사오육");
  const [mainTextL, setMainTextL] = useState("왼쪽 메인카피");
  const [subTextL, setSubTextL] = useState("왼쪽 서브카피");
  const [mainTextR, setMainTextR] = useState("오른쪽 메인카피");
  const [subTextR, setSubTextR] = useState("오른쪽 서브카피");
  const [textAlign, setTextAlign] = useState("left");

  const [mainSize, setMainSize] = useState(46);
  const [subSize, setSubSize] = useState(39);
  const [lineGap, setLineGap] = useState(26);
  const [gap, setGap] = useState(38);
  const [mainColor, setMainColor] = useState("#4C4C4C");
  const [subColor, setSubColor] = useState("#777777");
  const [accentColor, setAccentColor] = useState("#FF5A2E");

  const [objects, setObjects] = useState([]);
  const [groupOffsetX, setGroupOffsetX] = useState(0);
  const [groupOffsetY, setGroupOffsetY] = useState(0);
  const [dragListIdx, setDragListIdx] = useState(null);

  const [thumbImg, setThumbImg] = useState(null);
  const [crop, setCrop] = useState({ zoom: 1, panX: 0, panY: 0 });

  const [logo, setLogo] = useState(null); // {img,cx,cy,h,rot,cutApplied,cutOk}
  const [logoPos, setLogoPos] = useState("right");

  const [selection, setSelection] = useState(null); // {kind:'object'|'logo'|'zone', id?}
  const [showGuides, setShowGuides] = useState(true);
  const [fontWeb, setFontWeb] = useState(false);
  const [fontWebFail, setFontWebFail] = useState(false);
  const [issues, setIssues] = useState([]);
  const [metrics, setMetrics] = useState({});
  const [exportInfo, setExportInfo] = useState(null);
  const [error, setError] = useState(null);
  const [liveUrl, setLiveUrl] = useState(null);
  const [busy, setBusy] = useState(false);
  const [historyItems, setHistoryItems] = useState([]);
  const [historyBusy, setHistoryBusy] = useState(false);
  const [historyNotice, setHistoryNotice] = useState("");

  const canvasRef = useRef(null);
  const dragRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const faces = await Promise.all(
          FONT_SOURCES.map((f) => new FontFace(f.family, "url(" + f.url + ")", { weight: f.weight }).load())
        );
        if (cancelled) return;
        faces.forEach((f) => document.fonts.add(f));
        setFontWeb(true);
      } catch (e) { if (!cancelled) setFontWebFail(true); }
    })();
    return () => { cancelled = true; };
  }, []);

  const stateObj = {
    type, normalSub, relaxedLayout,
    mainText, subText, mainTextL, subTextL, mainTextR, subTextR, textAlign,
    mainSize, subSize, lineGap, gap, mainColor, subColor, accentColor,
    objects, groupOffsetX, groupOffsetY,
    thumbImg, crop, logo, logoPos,
  };
  const fontsState = { web: fontWeb };
  const zones = computeZones(stateObj);

  const clampObjFor = (o) => clampToZone(o, zones.obj);

  /* 유형/레이아웃/텍스트 변화로 오브젝트영역이 바뀌면 오브젝트를 새 영역 안으로 재클램프 */
  useEffect(() => {
    setObjects((prev) => prev.map((o) => clampToZone({ ...o }, zones.obj)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type, normalSub, relaxedLayout, Math.round(zones.obj ? zones.obj.x : 0), Math.round(zones.obj ? zones.obj.w : 0)]);
  useEffect(() => { setGroupOffsetX(0); setGroupOffsetY(0); }, [relaxedLayout]);
  useEffect(() => { if (type === "normal") { setGroupOffsetX(0); setGroupOffsetY(0); } }, [type]);

  /* 로고 영역 변경 시 새 영역으로 재배치(클램프) */
  useEffect(() => {
    if (!logo) return;
    const lz = logoZoneFor(stateObj, zones);
    if (!lz) return;
    setLogo((prev) => {
      if (!prev) return prev;
      const n = { ...prev };
      /* 최초 배치가 아니면 위치가 유효 범위를 벗어난 경우에만 이동 */
      return clampToZone(n, lz);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type, normalSub, relaxedLayout, logoPos]);

  const render = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const result = drawBanner(canvas, stateObj, fontsState, { preview: true, guides: showGuides, selection });
    setIssues(result.issues);
    setMetrics(result.metrics);
    setExportInfo(null);
    const cv = document.createElement("canvas");
    cv.width = W; cv.height = H;
    drawBanner(cv, stateObj, fontsState, { preview: true });
    setLiveUrl(cv.toDataURL("image/png"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type, normalSub, relaxedLayout, mainText, subText, mainTextL, subTextL, mainTextR, subTextR, textAlign,
      mainSize, subSize, lineGap, gap, mainColor, subColor, accentColor,
      objects, groupOffsetX, groupOffsetY, thumbImg, crop, logo, logoPos,
      showGuides, selection, fontWeb]);
  useEffect(() => { render(); }, [render]);

  /* ── 오브젝트 추가/조작 ── */
  const addObjectFile = async (f) => {
    if (!f || !f.type.startsWith("image/")) return;
    if (objects.length >= MAX_OBJECTS) { setError("오브젝트는 최대 " + MAX_OBJECTS + "개까지 추가할 수 있습니다."); return; }
    setBusy(true);
    try {
      const raw = await fileToImage(f);
      const r = await autoCutout(raw);
      const zone = zones.obj || { x: W - MARGIN - AREA_W, y: 0, w: AREA_W, h: H };
      const o = {
        id: OBJ_ID++, name: f.name, img: r.img, cutApplied: r.applied, cutOk: r.ok,
        cx: zone.x + zone.w / 2, cy: zone.y + zone.h / 2,
        h: Math.min(180, zone.h * 0.9), rot: 0,
      };
      setObjects((prev) => [clampObjFor(o), ...prev]);
      setSelection({ kind: "object", id: o.id });
      if (!r.ok) setError("'" + f.name + "' 배경 제거 실패(복잡한 배경) — 누끼 PNG로 다시 준비하는 것을 권장합니다.");
      else setError(null);
    } catch (e) { setError("오브젝트 추가 실패: " + e.message); }
    finally { setBusy(false); }
  };
  const updateObject = (id, patch) => {
    setObjects((prev) => prev.map((o) => (o.id === id ? clampObjFor({ ...o, ...patch }) : o)));
  };
  const removeObject = (id) => {
    setObjects((prev) => prev.filter((o) => o.id !== id));
    if (selection && selection.kind === "object" && selection.id === id) setSelection(null);
  };
  const reorderObjects = (from, to) => {
    setObjects((prev) => {
      if (from === to || from < 0 || to < 0 || from >= prev.length || to >= prev.length) return prev;
      const arr = [...prev];
      const [item] = arr.splice(from, 1);
      arr.splice(to, 0, item);
      return arr;
    });
  };

  /* ── 로고 ── */
  const handleLogoFile = async (f) => {
    if (!f) return;
    setBusy(true);
    try {
      const raw = await fileToImage(f);
      const cut = await autoCutout(raw);
      const trimmed = await trimTransparent(cut.img);
      const lz = logoZoneFor(stateObj, zones) || { x: W - MARGIN - 170, y: 10, w: 170, h: 45, minH: 20 };
      const n = {
        img: trimmed, cutApplied: cut.applied, cutOk: cut.ok,
        cx: lz.x + lz.w / 2, cy: lz.y + lz.h / 2, h: Math.min(lz.minH || 20, lz.h), rot: 0,
      };
      clampToZone(n, lz);
      setLogo(n);
      setSelection({ kind: "logo" });
      setError(null);
    } catch (e) { setError("로고 처리 실패: " + e.message); }
    finally { setBusy(false); }
  };
  const updateLogo = (patch) => {
    setLogo((prev) => {
      if (!prev) return prev;
      const lz = logoZoneFor(stateObj, zones);
      return clampToZone({ ...prev, ...patch }, lz || { x: 0, y: 0, w: W, h: H });
    });
  };

  const handleThumbFile = async (f) => {
    if (!f) return;
    try {
      setThumbImg(await fileToImage(f));
      setCrop({ zoom: 1, panX: 0, panY: 0 });
    } catch (e) { setError("썸네일 로드 실패: " + e.message); }
  };

  /* ── 캔버스 인터랙션 ── */
  const canvasPoint = (e) => {
    const cv = canvasRef.current;
    const rect = cv.getBoundingClientRect();
    const pt = e.touches ? e.touches[0] : e;
    return { x: (pt.clientX - rect.left) * (W / rect.width), y: (pt.clientY - rect.top) * (H / rect.height) };
  };
  const effectiveObjects = () => objects;

  const onCanvasDown = (e) => {
    if (type === "normal" && normalSub === "thumbbox") return;
    const p = canvasPoint(e);
    const effObjs = effectiveObjects();

    /* 1) 현재 선택된 엔티티의 핸들 우선 판정 */
    if (selection && selection.kind === "object") {
      const eo = effObjs.find((x) => x.id === selection.id);
      if (eo) {
        const mode = handleMode(eo, p.x, p.y);
        if (mode) { startEntityDrag(mode, "object", selection.id, p); e.preventDefault(); return; }
      }
    }
    if (selection && selection.kind === "logo" && logo) {
      const mode = handleMode(logo, p.x, p.y);
      if (mode) { startEntityDrag(mode, "logo", null, p); e.preventDefault(); return; }
    }

    /* 2) 오브젝트 히트테스트 (앞→뒤) */
    for (const eo of effObjs) {
      if (hitTest(eo, p.x, p.y)) {
        setSelection({ kind: "object", id: eo.id });
        startEntityDrag("move", "object", eo.id, p);
        e.preventDefault();
        return;
      }
    }
    /* 3) 로고 히트테스트 */
    if (logo && hitTest(logo, p.x, p.y)) {
      setSelection({ kind: "logo" });
      startEntityDrag("move", "logo", null, p);
      e.preventDefault();
      return;
    }
    /* 4) 오브젝트 "영역 박스" 자체 (완화형만 드래그 가능) */
    if (type === "relaxed" && pointInRect(zones.obj, p.x, p.y)) {
      setSelection({ kind: "zone" });
      dragRef.current = {
        mode: "zone",
        startOffX: groupOffsetX, startOffY: groupOffsetY,
        startMouse: p,
        objSnapshot: objects.map((o) => ({ id: o.id, cx: o.cx, cy: o.cy })),
      };
      e.preventDefault();
      return;
    }
    setSelection(null);
  };

  const startEntityDrag = (mode, kind, id, p) => {
    const delta0 = kind === "object" ? zones.objDelta : { dx: 0, dy: 0 };
    const raw = kind === "object" ? objects.find((o) => o.id === id) : logo;
    if (!raw) return;
    const rawMouse = { x: p.x - delta0.dx, y: p.y - delta0.dy };
    if (mode === "move") {
      dragRef.current = { mode, kind, id, delta0, dx: rawMouse.x - raw.cx, dy: rawMouse.y - raw.cy };
    } else if (mode === "scale") {
      const dist = Math.max(4, Math.hypot(rawMouse.x - raw.cx, rawMouse.y - raw.cy));
      dragRef.current = { mode, kind, id, delta0, startDist: dist, startH: raw.h };
    } else if (mode === "rotate") {
      const ang = Math.atan2(rawMouse.y - raw.cy, rawMouse.x - raw.cx);
      dragRef.current = { mode, kind, id, delta0, startAng: ang, startRot: raw.rot };
    }
  };

  const onCanvasMove = (e) => {
    const dr = dragRef.current;
    if (!dr) return;
    e.preventDefault();
    const p = canvasPoint(e);

    if (dr.mode === "zone") {
      const dx = p.x - dr.startMouse.x, dy = p.y - dr.startMouse.y;
      setGroupOffsetX(dr.startOffX + dx);
      setGroupOffsetY(dr.startOffY + dy);
      const snap = dr.objSnapshot;
      setObjects((prev) => prev.map((o) => {
        const s0 = snap.find((x) => x.id === o.id);
        if (!s0) return o;
        return clampToZone({ ...o, cx: s0.cx + dx, cy: s0.cy + dy }, zones.obj);
      }));
      return;
    }

    const rawMouse = { x: p.x - dr.delta0.dx, y: p.y - dr.delta0.dy };
    if (dr.kind === "object") {
      if (dr.mode === "move") updateObject(dr.id, { cx: rawMouse.x - dr.dx, cy: rawMouse.y - dr.dy });
      else if (dr.mode === "scale") {
        const o = objects.find((x) => x.id === dr.id);
        if (!o) return;
        const dist = Math.max(4, Math.hypot(rawMouse.x - o.cx, rawMouse.y - o.cy));
        updateObject(dr.id, { h: Math.max(15, dr.startH * (dist / dr.startDist)) });
      } else if (dr.mode === "rotate") {
        const o = objects.find((x) => x.id === dr.id);
        if (!o) return;
        const ang = Math.atan2(rawMouse.y - o.cy, rawMouse.x - o.cx);
        let rot = Math.round(dr.startRot + ((ang - dr.startAng) * 180) / Math.PI);
        while (rot > 180) rot -= 360; while (rot < -180) rot += 360;
        updateObject(dr.id, { rot });
      }
    } else if (dr.kind === "logo") {
      if (dr.mode === "move") updateLogo({ cx: rawMouse.x - dr.dx, cy: rawMouse.y - dr.dy });
      else if (dr.mode === "scale") {
        const dist = Math.max(4, Math.hypot(rawMouse.x - logo.cx, rawMouse.y - logo.cy));
        updateLogo({ h: Math.max(10, dr.startH * (dist / dr.startDist)) });
      } else if (dr.mode === "rotate") {
        const ang = Math.atan2(rawMouse.y - logo.cy, rawMouse.x - logo.cx);
        let rot = Math.round(dr.startRot + ((ang - dr.startAng) * 180) / Math.PI);
        while (rot > 180) rot -= 360; while (rot < -180) rot += 360;
        updateLogo({ rot });
      }
    }
  };
  const onCanvasUp = () => { dragRef.current = null; };

  /* ── 작업 히스토리 ── */
  const refreshHistory = useCallback(async () => {
    try { setHistoryItems(await listHistoryRecords()); }
    catch (e) { setHistoryNotice("히스토리를 불러오지 못했습니다: " + e.message); }
  }, []);
  useEffect(() => { refreshHistory(); }, [refreshHistory]);

  const snapshotForHistory = (previewUrl) => ({
    type, normalSub, relaxedLayout,
    mainText, subText, mainTextL, subTextL, mainTextR, subTextR, textAlign,
    mainSize, subSize, lineGap, gap, mainColor, subColor, accentColor,
    groupOffsetX, groupOffsetY, crop, logoPos,
    objects: objects.map((o) => ({ ...o, img: undefined, imgSrc: o.img && o.img.src })),
    logo: logo ? { ...logo, img: undefined, imgSrc: logo.img && logo.img.src } : null,
    thumbImgSrc: thumbImg && thumbImg.src,
    previewUrl,
  });

  const saveCurrentHistory = async (silent) => {
    setHistoryBusy(true);
    try {
      const cv = document.createElement("canvas");
      cv.width = W; cv.height = H;
      drawBanner(cv, stateObj, fontsState, {});
      const previewUrl = cv.toDataURL("image/jpeg", 0.72);
      const now = Date.now();
      const titleText = (isCenter ? (mainTextL || mainTextR) : mainText).trim();
      const record = {
        id: "work-" + now + "-" + Math.random().toString(36).slice(2, 7),
        createdAt: now, updatedAt: now,
        title: titleText || (type === "normal" ? "일반형 배너" : "완화형 배너"),
        snapshot: snapshotForHistory(previewUrl),
      };
      await historyTx("readwrite", (store) => store.put(record));
      await refreshHistory();
      if (!silent) setHistoryNotice("현재 작업을 히스토리에 저장했습니다.");
      return record;
    } catch (e) {
      setHistoryNotice("히스토리 저장 실패: " + e.message);
      return null;
    } finally { setHistoryBusy(false); }
  };

  const restoreHistory = async (item) => {
    if (!item || !item.snapshot) return;
    setHistoryBusy(true);
    try {
      const s = item.snapshot;
      setType(s.type); setNormalSub(s.normalSub); setRelaxedLayout(s.relaxedLayout);
      setMainText(s.mainText || ""); setSubText(s.subText || "");
      setMainTextL(s.mainTextL || ""); setSubTextL(s.subTextL || "");
      setMainTextR(s.mainTextR || ""); setSubTextR(s.subTextR || "");
      setTextAlign(s.textAlign || "left");
      setMainSize(s.mainSize); setSubSize(s.subSize); setLineGap(s.lineGap); setGap(s.gap);
      setMainColor(s.mainColor); setSubColor(s.subColor); setAccentColor(s.accentColor);
      setGroupOffsetX(s.groupOffsetX || 0); setGroupOffsetY(s.groupOffsetY || 0);
      setCrop(s.crop || { zoom: 1, panX: 0, panY: 0 }); setLogoPos(s.logoPos || "right");
      const restoredObjects = await Promise.all((s.objects || []).map(async (o) => ({ ...o, img: await loadImg(o.imgSrc) })));
      setObjects(restoredObjects);
      setThumbImg(s.thumbImgSrc ? await loadImg(s.thumbImgSrc) : null);
      setLogo(s.logo && s.logo.imgSrc ? { ...s.logo, img: await loadImg(s.logo.imgSrc) } : null);
      setSelection(null); setError(null);
      setHistoryNotice("‘" + item.title + "’ 작업을 불러왔습니다. 지금 상태에서 계속 수정할 수 있습니다.");
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (e) { setHistoryNotice("히스토리 복원 실패: " + e.message); }
    finally { setHistoryBusy(false); }
  };

  const deleteHistory = async (id) => {
    try { await historyTx("readwrite", (store) => store.delete(id)); await refreshHistory(); }
    catch (e) { setHistoryNotice("히스토리 삭제 실패: " + e.message); }
  };

  /* ── 내보내기 ── */
  const dataUrlToBlob = (dataUrl) => {
    const bin = atob(dataUrl.split(",")[1]);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: "image/png" });
  };
  const [pendingSave, setPendingSave] = useState(null);
  const [saveName, setSaveName] = useState("");
  const saveDataUrl = async (dataUrl, suggestedName) => {
    const kb = Math.round((dataUrl.length * 3) / 4 / 1024);
    if (typeof window.showSaveFilePicker === "function") {
      try {
        const handle = await window.showSaveFilePicker({
          suggestedName,
          types: [{ description: "PNG 이미지", accept: { "image/png": [".png"] } }],
        });
        const writable = await handle.createWritable();
        await writable.write(dataUrlToBlob(dataUrl));
        await writable.close();
        setExportInfo({ kb, ok: kb <= MAX_KB, name: handle.name });
        return;
      } catch (e) { if (e && e.name === "AbortError") return; }
    }
    setSaveName(suggestedName);
    setPendingSave({ dataUrl, kb });
  };
  const confirmFallbackSave = () => {
    if (!pendingSave) return;
    let name = saveName.trim() || "bizboard.png";
    if (!name.toLowerCase().endsWith(".png")) name += ".png";
    const a = document.createElement("a");
    a.href = pendingSave.dataUrl; a.download = name; a.click();
    setExportInfo({ kb: pendingSave.kb, ok: pendingSave.kb <= MAX_KB, name });
    setPendingSave(null);
  };
  const exportFull = async () => {
    await saveCurrentHistory(true);
    const cv = document.createElement("canvas");
    cv.width = W; cv.height = H;
    drawBanner(cv, stateObj, fontsState, {});
    saveDataUrl(cv.toDataURL("image/png"), "bizboard_full_1029x258.png");
  };
  const exportObjectArea = () => {
    const zone = type === "normal" ? { x: W - MARGIN - AREA_W, y: 0, w: AREA_W, h: H } : zones.obj;
    if (!zone) return;
    const cv = document.createElement("canvas");
    cv.width = THUMB_W; cv.height = THUMB_H;
    const ctx = cv.getContext("2d");
    const sc = Math.min(THUMB_W / zone.w, THUMB_H / zone.h);
    ctx.save();
    ctx.translate((THUMB_W - zone.w * sc) / 2, (THUMB_H - zone.h * sc) / 2);
    ctx.scale(sc, sc);
    ctx.translate(-zone.x, -zone.y);
    for (let i = objects.length - 1; i >= 0; i--) {
      const o = objects[i];
      const d = entDims(o);
      ctx.save();
      ctx.translate(o.cx, o.cy);
      ctx.rotate((o.rot * Math.PI) / 180);
      ctx.drawImage(o.img, -d.w / 2, -d.h / 2, d.w, d.h);
      ctx.restore();
    }
    ctx.restore();
    saveDataUrl(cv.toDataURL("image/png"), "bizboard_object_315x258.png");
  };
  const exportThumbArea = () => {
    if (!thumbImg) { setError("썸네일 이미지를 먼저 업로드하세요."); return; }
    saveDataUrl(makeThumbCanvas(thumbImg, crop).toDataURL("image/png"), "bizboard_thumbnail_315x258.png");
  };

  const failCount = issues.filter((i) => i.level === "fail").length;
  const isCenter = type === "relaxed" && relaxedLayout === "center";
  const isThumb = type === "normal" && normalSub === "thumbbox";
  const selObj = selection && selection.kind === "object" ? objects.find((o) => o.id === selection.id) : null;
  const logoMin = type === "relaxed" ? 35 : (isThumb ? 20 : 20);
  const logoMax = isThumb ? 46 : (type === "relaxed" ? 45 : 45);

  return (
    <div style={{ minHeight: "100vh", background: C.paper, color: C.ink, fontFamily: FALLBACK, paddingBottom: 80 }}>
      <style>{"@media (max-width: 1280px) { .bz-panels { grid-template-columns: 1fr !important; } .bz-top { grid-template-columns: 1fr !important; } } input[type='text'], input:not([type]), textarea { transition: border-color 0.15s; } .bz-panels input:focus, .bz-top input:focus { outline: none; border-color: " + C.primary + " !important; }"}</style>
      <header style={{ borderBottom: "1px solid " + C.line, background: C.card, padding: "18px 24px 14px" }}>
        <div style={{ maxWidth: 1920, margin: "0 auto" }}>
          <div style={{ fontSize: 11, letterSpacing: "0.3em", color: C.primaryDark, fontWeight: 700 }}>KAKAO BIZBOARD STUDIO</div>
          <h1 style={{ margin: "6px 0 0", fontSize: 22, fontWeight: 800 }}>톡비즈보드 배너 메이커</h1>
        </div>
      </header>

      <main style={{ maxWidth: 1920, margin: "0 auto", padding: "18px 24px 0" }}>
        <div className="bz-top" style={{ display: "grid", gridTemplateColumns: "3fr 1fr", gap: 18, alignItems: "start", marginBottom: 18 }}>
          <section style={{ background: C.card, border: "1px solid " + C.line, borderRadius: 20, boxShadow: "0 2px 10px rgba(90,143,250,0.06)", padding: 14 }}>
            <div style={{ background: "#F3F3F3", borderRadius: 6, border: "1px solid " + C.line, overflow: "hidden", lineHeight: 0 }}>
              <canvas
                ref={canvasRef} width={W} height={H}
                style={{ width: "100%", height: "auto", display: "block", touchAction: "none", cursor: isThumb ? "default" : "grab" }}
                onMouseDown={onCanvasDown} onMouseMove={onCanvasMove} onMouseUp={onCanvasUp} onMouseLeave={onCanvasUp}
                onTouchStart={onCanvasDown} onTouchMove={onCanvasMove} onTouchEnd={onCanvasUp}
              />
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 8, flexWrap: "wrap", gap: 8 }}>
              <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: C.sub, cursor: "pointer" }}>
                <input type="checkbox" checked={showGuides} onChange={(e) => setShowGuides(e.target.checked)} />
                가이드: <span style={{ color: C.fail }}>여백48</span> · <span style={{ color: C.zoneText }}>텍스트</span> · <span style={{ color: C.zoneObj }}>오브젝트</span> · <span style={{ color: C.zoneLogo }}>로고</span>
              </label>
              <div style={{ fontSize: 12, color: C.sub }}>
                {metrics.textW ? "카피 폭 " + metrics.textW + "px" : ""}
                {selObj ? " · 선택 " + Math.round(entDims(selObj).w) + "×" + Math.round(selObj.h) + "px / " + selObj.rot + "°" : ""}
                {selection && selection.kind === "logo" && logo ? " · 로고 " + Math.round(entDims(logo).w) + "×" + Math.round(logo.h) + "px / " + logo.rot + "°" : ""}
              </div>
            </div>

            {issues.length > 0 && (
              <div style={{ marginTop: 8, display: "grid", gap: 4 }}>
                {issues.map((iss, i) => (
                  <div key={i} style={{ fontSize: 12.5, color: iss.level === "fail" ? C.fail : C.warn, fontWeight: 600, lineHeight: 1.5 }}>
                    {iss.level === "fail" ? "✕ " : "△ "}{iss.msg}
                  </div>
                ))}
              </div>
            )}
            {fontWebFail && (
              <div style={{ marginTop: 8, fontSize: 12, color: C.warn, lineHeight: 1.6 }}>
                △ 이 미리보기 환경에서는 보안 정책으로 웹폰트(CDN) 로드가 차단되어 시스템 폰트로 표시됩니다. 실제 배포 시 정상 로드됩니다.
              </div>
            )}
            {busy && <div style={{ marginTop: 8, fontSize: 12, color: C.pass, fontWeight: 700 }}>이미지 처리 중…</div>}
            {error && <div style={{ marginTop: 8, fontSize: 12.5, color: C.fail, lineHeight: 1.6 }}>{error}</div>}

            <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
              <button onClick={exportFull}
                style={{ flex: "2 1 260px", padding: "13px 0", borderRadius: 999, border: "none", background: failCount > 0 ? C.warn : C.primary, color: "#fff", fontSize: 14, fontWeight: 700, cursor: "pointer", boxShadow: failCount > 0 ? "none" : "0 4px 14px rgba(90,143,250,0.35)" }}>
                {(failCount > 0 ? "⚠ 위반 " + failCount + "건 — " : "") + "풀버전 PNG (1029×258 · 투명)"}
              </button>
              {type === "normal" && !isThumb && (
                <button onClick={exportObjectArea}
                  style={{ flex: "1 1 180px", padding: "11px 0", borderRadius: 999, border: "1.5px solid " + C.primary, background: "#fff", color: C.primary, fontSize: 13, fontWeight: 700, cursor: "pointer" }}>
                  오브젝트 영역 PNG (315×258)
                </button>
              )}
              {isThumb && (
                <button onClick={exportThumbArea}
                  style={{ flex: "1 1 180px", padding: "11px 0", borderRadius: 999, border: "1.5px solid " + C.primary, background: "#fff", color: C.primary, fontSize: 13, fontWeight: 700, cursor: "pointer" }}>
                  썸네일 영역 PNG (315×258)
                </button>
              )}
            </div>
            {exportInfo && (
              <div style={{
                marginTop: 10, padding: "10px 14px", borderRadius: 14, fontSize: 13, fontWeight: 700,
                background: exportInfo.ok ? "#EDF4EE" : "#FBEEEC",
                border: "1px solid " + (exportInfo.ok ? "#BCD6C0" : "#E4B7B1"),
                color: exportInfo.ok ? "#2C6E3F" : C.fail,
              }}>
                {(exportInfo.ok ? "✓ " : "✕ ") + exportInfo.name + " — " + exportInfo.kb + "KB" + (exportInfo.ok ? " (300KB 이내)" : " · 300KB 초과, 이미지 압축 필요")}
              </div>
            )}
          </section>

          <section style={{ background: C.card, border: "1px solid " + C.line, borderRadius: 20, boxShadow: "0 2px 10px rgba(90,143,250,0.06)", padding: 14, position: "sticky", top: 12 }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: C.sub, letterSpacing: "0.1em", marginBottom: 10 }}>실제 적용 미리보기</div>
            <FriendTabPreview bannerUrl={liveUrl} />
          </section>
        </div>

        <section style={{ background: C.card, border: "1px solid " + C.line, borderRadius: 20, boxShadow: "0 2px 10px rgba(90,143,250,0.06)", padding: 18, marginBottom: 18 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap", marginBottom: 12 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: 15, fontWeight: 800 }}>History</h2>
              <div style={{ marginTop: 4, fontSize: 11.5, color: C.sub }}>최근 30일 작업 · 항목을 누르면 텍스트, 이미지, 오브젝트 위치와 크기까지 편집 상태로 복원됩니다.</div>
            </div>
            <button onClick={() => saveCurrentHistory(false)} disabled={historyBusy}
              style={{ padding: "9px 16px", borderRadius: 999, border: "none", background: C.primary, color: "#fff", fontSize: 12.5, fontWeight: 700, cursor: historyBusy ? "wait" : "pointer", opacity: historyBusy ? 0.65 : 1 }}>
              {historyBusy ? "처리 중…" : "+ 현재 작업 저장"}
            </button>
          </div>
          {historyNotice && <div style={{ fontSize: 12, color: C.primaryDark, background: C.primarySoft, border: "1px solid " + C.line, borderRadius: 12, padding: "9px 11px", marginBottom: 10 }}>{historyNotice}</div>}
          {historyItems.length === 0 ? (
            <div style={{ padding: "18px 12px", border: "1px dashed " + C.line, borderRadius: 14, textAlign: "center", fontSize: 12, color: C.sub }}>저장된 작업이 없습니다. 작업 중 ‘현재 작업 저장’을 누르거나 풀버전 PNG를 내보내면 자동으로 기록됩니다.</div>
          ) : (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: 10 }}>
              {historyItems.map((item) => (
                <div key={item.id} style={{ border: "1px solid " + C.line, borderRadius: 14, overflow: "hidden", background: "#fff" }}>
                  <button onClick={() => restoreHistory(item)} style={{ display: "block", width: "100%", padding: 0, border: 0, background: "#fff", cursor: "pointer", textAlign: "left" }}>
                    <div style={{ aspectRatio: "1029/258", background: "#F3F3F3", overflow: "hidden" }}>
                      {item.snapshot && item.snapshot.previewUrl ? <img src={item.snapshot.previewUrl} alt="작업 미리보기" style={{ width: "100%", height: "100%", objectFit: "contain", display: "block" }} /> : null}
                    </div>
                    <div style={{ padding: "10px 11px 8px" }}>
                      <div style={{ fontSize: 12.5, fontWeight: 800, color: C.ink, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{item.title}</div>
                      <div style={{ marginTop: 3, fontSize: 11, color: C.sub }}>{new Date(item.updatedAt).toLocaleString("ko-KR")}</div>
                    </div>
                  </button>
                  <div style={{ display: "flex", borderTop: "1px solid " + C.line }}>
                    <button onClick={() => restoreHistory(item)} style={{ flex: 1, border: 0, background: "#fff", color: C.primaryDark, fontSize: 11.5, fontWeight: 700, padding: "8px 4px", cursor: "pointer" }}>불러와 수정</button>
                    <button onClick={() => deleteHistory(item.id)} style={{ border: 0, borderLeft: "1px solid " + C.line, background: "#fff", color: C.fail, fontSize: 11.5, padding: "8px 12px", cursor: "pointer" }}>삭제</button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <div className="bz-panels" style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1.2fr", gap: 18, alignItems: "start" }}>

          {/* 패널 1: 배너 형태 */}
          <section style={{ background: C.card, border: "1px solid " + C.line, borderRadius: 20, boxShadow: "0 2px 10px rgba(90,143,250,0.06)", padding: 18 }}>
            <h2 style={{ margin: "0 0 14px", fontSize: 15, fontWeight: 800 }}>배너 형태</h2>
            <Field label="유형">
              <SegRow value={type} onChange={(v) => { setType(v); setError(null); setSelection(null); }}
                options={[{ v: "normal", label: "일반형" }, { v: "relaxed", label: "완화형" }]} />
            </Field>
            {type === "normal" ? (
              <Field label="일반형 세부 형태" hint="좌우 48px 여백 · 이미지~카피 간격 50px 고정 (오브젝트 영역은 규격상 고정 위치)">
                <SegRow value={normalSub} onChange={(v) => { setNormalSub(v); setSelection(null); }}
                  options={[{ v: "nukki", label: "오브젝트형 (누끼 조합)" }, { v: "thumbbox", label: "썸네일-박스형" }]} />
              </Field>
            ) : (
              <div>
                <Field label="완화형 레이아웃" hint="오브젝트+텍스트 전체가 이 레이아웃 기준으로 항상 가로 중앙정렬됩니다.">
                  <SegRow value={relaxedLayout} onChange={(v) => { setRelaxedLayout(v); setSelection(null); }}
                    options={[
                      { v: "left", label: "오브젝트 좌측형" },
                      { v: "center", label: "오브젝트 중앙형" },
                      { v: "right", label: "오브젝트 우측형" },
                    ]} />
                </Field>
                <Field label="텍스트~오브젝트 간격 (최소 33 · 권장 35~40)">
                  <NumSlider min={33} max={70} value={gap} onChange={setGap} />
                </Field>
              </div>
            )}
            <div style={{ fontSize: 11.5, color: C.sub, lineHeight: 1.7, marginTop: 8, background: C.primarySoft, border: "1px solid " + C.line, borderRadius: 14, padding: "10px 12px" }}>
              {type === "relaxed"
                ? "완화형 오브젝트영역(초록)은 텍스트~오브젝트 간격(33~40px)과 좌우 48px 여백을 고려해 계산되며, 최대 438px를 넘지 않고 텍스트가 길어지면 자동으로 줄어듭니다. 그 영역 안에서 오브젝트를 자유롭게 드래그·확대축소·회전할 수 있고, 영역 빈 곳을 클릭하면 영역 자체를 좌우로 드래그해 그룹 위치를 조정할 수 있습니다."
                : "일반형 오브젝트영역은 규격상 우측 315×258에 고정되어 영역 자체는 이동할 수 없습니다."}
            </div>
          </section>

          {/* 패널 2: 카피 */}
          <section style={{ background: C.card, border: "1px solid " + C.line, borderRadius: 20, boxShadow: "0 2px 10px rgba(90,143,250,0.06)", padding: 18 }}>
            <h2 style={{ margin: "0 0 4px", fontSize: 15, fontWeight: 800 }}>
              카피 <span style={{ fontSize: 11, fontWeight: 600, color: C.sub }}>
                {type === "normal" ? "Spoqa Han Sans · 메인48/서브39 고정" : "Pretendard · 자간 조정 불가"}
              </span>
            </h2>
            {type === "relaxed" && (
              <div style={{ fontSize: 11, color: C.sub, marginBottom: 10 }}>강조는 *별표*로 감싸기. 예: 오늘만 *50% 할인*</div>
            )}
            {isCenter ? (
              <div>
                <Field label="좌측 메인카피"><TextInput value={mainTextL} onChange={setMainTextL} /></Field>
                <Field label="좌측 서브카피"><TextInput value={subTextL} onChange={setSubTextL} /></Field>
                <Field label="우측 메인카피"><TextInput value={mainTextR} onChange={setMainTextR} /></Field>
                <Field label="우측 서브카피"><TextInput value={subTextR} onChange={setSubTextR} /></Field>
              </div>
            ) : (
              <div>
                <Field label="메인카피 (한 줄)"><TextInput value={mainText} onChange={setMainText} /></Field>
                <Field label="서브카피 (한 줄)"><TextInput value={subText} onChange={setSubText} /></Field>
              </div>
            )}
            {type === "relaxed" && (
              <div>
                <Field label="텍스트 정렬 (텍스트 영역 내)">
                  <SegRow value={textAlign} onChange={setTextAlign}
                    options={[{ v: "left", label: "좌측" }, { v: "center", label: "중앙" }, { v: "right", label: "우측" }]} />
                </Field>
                <Field label="메인카피 크기 (39~51px)"><NumSlider min={39} max={51} value={mainSize} onChange={setMainSize} /></Field>
                <Field label="서브카피 크기 (39~51px)"><NumSlider min={39} max={51} value={subSize} onChange={setSubSize} /></Field>
                <Field label="줄간격 (권장 24~28px)"><NumSlider min={24} max={28} value={lineGap} onChange={setLineGap} /></Field>
                <Field label="메인카피 색상"><ColorSwatch colors={["#4C4C4C"]} value={mainColor} onChange={setMainColor} /></Field>
                <Field label="서브카피 색상"><ColorSwatch colors={SUB_COLORS_RELAXED} value={subColor} onChange={setSubColor} /></Field>
                <Field label="강조 컬러 (피커 · hex 직접 입력)"><ColorPicker value={accentColor} onChange={setAccentColor} /></Field>
              </div>
            )}
          </section>

          {/* 패널 3: 오브젝트 · 로고 */}
          <section style={{ background: C.card, border: "1px solid " + C.line, borderRadius: 20, boxShadow: "0 2px 10px rgba(90,143,250,0.06)", padding: 18 }}>
            <h2 style={{ margin: "0 0 14px", fontSize: 15, fontWeight: 800 }}>{isThumb ? "썸네일 · 로고" : "오브젝트 · 로고"}</h2>

            {isThumb ? (
              <div>
                <Field label="썸네일 이미지 (통이미지 · 315×258 크롭)">
                  <UploadBox label="썸네일 업로드" onFile={handleThumbFile} />
                </Field>
                {thumbImg && (
                  <Field label="노출 영역 선택 (드래그 이동 · 확대/축소)">
                    <ThumbCropEditor img={thumbImg} crop={crop} onChange={setCrop} />
                  </Field>
                )}
              </div>
            ) : (
              <div>
                <Field label={"오브젝트 추가 (누끼 · 최대 " + MAX_OBJECTS + "개)"}
                  hint="배경이 있으면 자동 누끼 적용. 캔버스에서 선택 → 드래그 이동 · 코너 핸들 확대축소 · 상단 핸들 회전.">
                  <UploadBox label="이미지 추가 (여러 개 가능)" multiple onFile={addObjectFile} />
                </Field>

                {objects.length > 0 && (
                  <Field label={"레이어 목록 (" + objects.length + "/" + MAX_OBJECTS + " · 위 = 맨 앞 · 드래그로 순서 변경)"}>
                    <div style={{ display: "grid", gap: 6 }}>
                      {objects.map((o, i) => (
                        <div key={o.id}
                          draggable
                          onDragStart={() => setDragListIdx(i)}
                          onDragOver={(e) => e.preventDefault()}
                          onDrop={(e) => { e.preventDefault(); if (dragListIdx != null) reorderObjects(dragListIdx, i); setDragListIdx(null); }}
                          onDragEnd={() => setDragListIdx(null)}
                          onClick={() => setSelection({ kind: "object", id: o.id })}
                          style={{
                            display: "flex", alignItems: "center", gap: 8, padding: "6px 8px", borderRadius: 12, cursor: "grab",
                            border: selection && selection.kind === "object" && selection.id === o.id ? "2px solid " + C.ink : "1px solid " + C.line,
                            background: dragListIdx === i ? "#EEF3FA" : (selection && selection.kind === "object" && selection.id === o.id) ? "#FFFBEA" : "#F8F9FD",
                            opacity: dragListIdx === i ? 0.6 : 1,
                          }}>
                          <span style={{ fontSize: 13, color: C.sub, userSelect: "none" }}>⠿</span>
                          <span style={{ fontSize: 11, fontWeight: 800, color: C.sub, width: 16 }}>{i + 1}</span>
                          <img src={o.img.src} alt={o.name} style={{ width: 38, height: 38, objectFit: "contain", background: "#fff", borderRadius: 6, border: "1px solid " + C.line }} />
                          <span style={{ flex: 1, fontSize: 12, color: C.ink, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {o.name}{o.cutApplied ? " · 누끼적용" : ""}{!o.cutOk ? " · 누끼실패" : ""}
                          </span>
                          <button onClick={(e) => { e.stopPropagation(); removeObject(o.id); }} title="삭제"
                            style={{ border: "1px solid " + C.fail, background: "#fff", color: C.fail, borderRadius: 5, cursor: "pointer", fontSize: 12, padding: "2px 7px" }}>✕</button>
                        </div>
                      ))}
                    </div>
                  </Field>
                )}

                {selObj && (
                  <div style={{ border: "1px solid " + C.line, borderRadius: 14, padding: "12px 12px 4px", background: C.primarySoft, marginBottom: 13 }}>
                    <div style={{ fontSize: 12, fontWeight: 800, marginBottom: 10, color: C.ink }}>
                      선택: {selObj.name} <span style={{ color: C.sub, fontWeight: 600 }}>(캔버스 핸들로도 조절 가능)</span>
                    </div>
                    <Field label={"크기 (높이 px · 실제 " + Math.round(entDims(selObj).w) + "×" + Math.round(selObj.h) + ")"}>
                      <NumSlider min={15} max={258} value={Math.round(selObj.h)} onChange={(v) => updateObject(selObj.id, { h: v })} />
                    </Field>
                    <Field label="회전 (°)">
                      <NumSlider min={-180} max={180} value={selObj.rot} onChange={(v) => updateObject(selObj.id, { rot: v })} unit="°" />
                    </Field>
                  </div>
                )}
              </div>
            )}

            <Field label="로고 (선택 · 업로드 시 누끼·유효영역 트림 후 로고영역 최소높이로 적용)">
              <UploadBox label="로고 업로드" onFile={handleLogoFile} />
              {logo && (
                <button onClick={() => { setLogo(null); if (selection && selection.kind === "logo") setSelection(null); }}
                  style={{ marginTop: 6, fontSize: 12, color: C.fail, background: "none", border: "none", cursor: "pointer", padding: 0 }}>
                  ✕ 로고 제거
                </button>
              )}
            </Field>
            {logo && (
              <div>
                {isThumb ? (
                  <div style={{ fontSize: 12, color: C.sub, lineHeight: 1.6, marginBottom: 10 }}>
                    썸네일박스 로고는 박스 내 우상단(상8·우8, 120×46 영역) 기준으로 배치되며, 캔버스에서 선택해 세부 위치·크기를 조절할 수 있습니다.
                  </div>
                ) : type === "normal" ? (
                  <Field label="로고 위치 (오브젝트 영역 내 170×45)">
                    <SegRow value={logoPos} onChange={setLogoPos}
                      options={[{ v: "left", label: "좌측 상단" }, { v: "right", label: "우측 상단" }]} />
                  </Field>
                ) : (
                  <div>
                    <Field label={"로고 위치 (로고 영역 내 200×40 · 상단 고정" + (isCenter ? " · 중앙형은 좌·우 로고영역이 모두 표시됩니다" : "") + ")"}>
                      <SegRow value={logoPos} onChange={setLogoPos}
                        options={[{ v: "left", label: "좌측 상단" }, { v: "right", label: "우측 상단" }]} />
                    </Field>
                  </div>
                )}
                <div
                  onClick={() => setSelection({ kind: "logo" })}
                  style={{
                    border: "1.5px solid " + (selection && selection.kind === "logo" ? C.primary : C.line), borderRadius: 14,
                    padding: "10px 12px 4px", background: selection && selection.kind === "logo" ? "#FFFBEA" : "#F8F9FD", cursor: "pointer",
                  }}>
                  <div style={{ fontSize: 12, fontWeight: 800, marginBottom: 8, color: C.ink }}>
                    {selection && selection.kind === "logo" ? "선택됨 — 캔버스 핸들로도 조절 가능" : "클릭해서 선택"}
                  </div>
                  <Field label={"로고 크기 (높이 " + logoMin + "~" + logoMax + "px · 실제 " + Math.round(entDims(logo).w) + "×" + Math.round(logo.h) + ")"}>
                    <NumSlider min={logoMin} max={logoMax} value={Math.round(logo.h)} onChange={(v) => updateLogo({ h: v })} />
                  </Field>
                  <Field label="회전 (°)">
                    <NumSlider min={-45} max={45} value={logo.rot} onChange={(v) => updateLogo({ rot: v })} unit="°" />
                  </Field>
                </div>
              </div>
            )}
          </section>
        </div>

        <div style={{ fontSize: 12, color: C.sub, marginTop: 16, lineHeight: 1.7 }}>
          규격 1029×258 · 300KB 이하 · 배경 없는 투명 PNG. 좌우 48px 여백, 일반형 이미지~카피 간격 50px, 완화형 오브젝트 전체 폭 438px 제한이 자동으로 지켜집니다. 등록 전 카카오모먼트 심사 기준을 최종 확인하세요.
        </div>
      </main>

      {pendingSave && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(34,36,46,0.45)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 50 }}>
          <div style={{ background: "#fff", borderRadius: 12, padding: 22, width: 360, maxWidth: "90%", boxShadow: "0 16px 40px rgba(34,36,46,0.25)" }}>
            <div style={{ fontWeight: 800, fontSize: 15, marginBottom: 12 }}>파일명 지정</div>
            <input value={saveName} onChange={(e) => setSaveName(e.target.value)} style={inputStyle} autoFocus
              onKeyDown={(e) => { if (e.key === "Enter") confirmFallbackSave(); }} />
            <div style={{ fontSize: 11, color: C.sub, marginTop: 8, lineHeight: 1.5 }}>
              이 브라우저 환경에서는 폴더 선택 창이 지원되지 않아, 브라우저의 다운로드 위치 설정에 따라 저장됩니다.
            </div>
            <div style={{ display: "flex", gap: 8, marginTop: 14 }}>
              <button onClick={confirmFallbackSave}
                style={{ flex: 1, padding: "11px 0", borderRadius: 999, border: "none", background: C.primary, color: "#fff", fontWeight: 700, cursor: "pointer" }}>저장</button>
              <button onClick={() => setPendingSave(null)}
                style={{ flex: 1, padding: "11px 0", borderRadius: 999, border: "1px solid " + C.line, background: "#fff", color: C.sub, fontWeight: 700, cursor: "pointer" }}>취소</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
