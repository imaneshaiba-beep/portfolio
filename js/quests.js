// Quests — DA 3 "carnet". The side quests are the pages of an open notebook: each page is drawn on a
// canvas texture, then a WebGL sheet curls over the spine when you drag a corner, press →, or scroll.
// Content comes from Sanity (`quest` documents). The same content is also written as real HTML
// (.cn__index) for keyboard and screen-reader users.
import { t } from "./i18n.js"; // first: translates the page before anything else runs
import { sanityQuery, imageUrl } from "./sanity.js";
import { play, initSoundToggle } from "./sound.js";
import "./glass.js";

const QUERY = `*[_type == "quest"] | order(ordre asc) {
  _id, titre, ordre, statut, description, outils, lien, "slug": slug.current,
  "apercu": apercu { alt, hotspot, "url": asset->url, "ext": asset->extension }
}`;
const STATUS_LABEL = { done: t("status.done"), "in-progress": t("status.in-progress"), next: t("status.next") };

const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const root = document.querySelector("[data-cn]");
const book = document.querySelector("[data-book]");
const canvas = document.querySelector("[data-canvas]");
const status = document.querySelector("[data-status]");
const hint = document.querySelector("[data-hint]");
const message = document.querySelector("[data-message]");
const counter = document.querySelector("[data-count]");
const btnPrev = document.querySelector("[data-prev]");
const btnNext = document.querySelector("[data-next]");
const indexList = document.querySelector("[data-index]");
const tabsEl = document.querySelector("[data-tabs]");
const TAB_COLORS = ["#f6d76d", "#f6c3d6", "#dcc3a0", "#bcd6e6"];

// ---------------------------------------------------------------- page drawing (2D canvas)
const PW = 1000, PH = 1333, TEX_W = 1000, TEX_H = 1333, K = TEX_W / PW;   // logical page, texture size
const F_HAND = '"i eat crayons", "Comic Sans MS", cursive';
const F_TYPE = '"Tox Typewriter", "Special Elite", "Courier New", monospace';
const INK = "#2b2420", MUTED = "rgba(43,36,32,.72)", PAPER = "#fbf7ef", BRICK = "#c23b32", YELLOW = "#f6d76d";

function newPage() { // `base` = paper + fixed text; `c` = base + the loose collage items (what the GPU sees)
  const base = document.createElement("canvas"); base.width = TEX_W; base.height = TEX_H;
  const ctx = base.getContext("2d"); ctx.scale(K, K);
  const c = document.createElement("canvas"); c.width = TEX_W; c.height = TEX_H;
  return { base, ctx, c, cctx: c.getContext("2d"), regions: [], items: [] };
}
function compose(p) { // paint the loose items over the base, in stacking order
  const x = p.cctx; x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, TEX_W, TEX_H); x.drawImage(p.base, 0, 0); x.setTransform(K, 0, 0, K, 0, 0);
  for (const it of p.items) {
    x.save(); x.translate(it.x, it.y); x.rotate(it.rot); x.scale(it.s, it.s);
    x.drawImage(it.sp.c, -it.sp.c.width / K / 2, -it.sp.c.height / K / 2, it.sp.c.width / K, it.sp.c.height / K); x.restore();
  }
}
function paper(ctx, side) { // cream sheet, bullet-journal dots, shading towards the spine
  ctx.fillStyle = PAPER; ctx.fillRect(0, 0, PW, PH);
  ctx.fillStyle = "rgba(43,36,32,.13)";
  for (let y = 70; y < PH; y += 50) for (let x = 50; x < PW; x += 50) { ctx.beginPath(); ctx.arc(x, y, 2.1, 0, 6.3); ctx.fill(); }
  const g = ctx.createLinearGradient(side === "L" ? PW - 130 : 0, 0, side === "L" ? PW : 130, 0);
  g.addColorStop(side === "L" ? 0 : 0, side === "L" ? "rgba(41,28,18,0)" : "rgba(41,28,18,.26)");
  g.addColorStop(1, side === "L" ? "rgba(41,28,18,.26)" : "rgba(41,28,18,0)");
  ctx.fillStyle = g; ctx.fillRect(side === "L" ? PW - 130 : 0, 0, 130, PH);
  const e = ctx.createLinearGradient(side === "L" ? 0 : PW - 40, 0, side === "L" ? 40 : PW, 0); // outer edge
  e.addColorStop(0, side === "L" ? "rgba(41,28,18,.1)" : "rgba(41,28,18,0)"); e.addColorStop(1, side === "L" ? "rgba(41,28,18,0)" : "rgba(41,28,18,.1)");
  ctx.fillStyle = e; ctx.fillRect(side === "L" ? 0 : PW - 40, 0, 40, PH);
}
function text(ctx, str, x, y, font, color = INK, align = "left", spacing = 0) {
  ctx.font = font; ctx.fillStyle = color; ctx.textAlign = align; ctx.letterSpacing = `${spacing}px`;
  ctx.fillText(str, x, y); ctx.letterSpacing = "0px"; ctx.textAlign = "left";
}
function wrap(ctx, str, maxW) {
  const lines = []; let line = "";
  for (const w of String(str || "").split(/\s+/)) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxW && line) { lines.push(line); line = w; } else line = test;
  }
  if (line) lines.push(line);
  return lines;
}
function statusIcon(ctx, x, y, r, st) { // the hand-drawn circle used all over the portfolio
  ctx.save(); ctx.lineWidth = 4; ctx.strokeStyle = INK; ctx.lineCap = "round"; ctx.lineJoin = "round";
  if (st === "in-progress") { ctx.fillStyle = YELLOW; ctx.beginPath(); ctx.arc(x, y, r, Math.PI / 2, Math.PI * 1.5); ctx.fill(); }
  if (st === "next") ctx.setLineDash([7, 7]);
  ctx.beginPath(); ctx.arc(x, y, r, 0, 6.3); ctx.stroke(); ctx.setLineDash([]);
  if (st === "done") { ctx.beginPath(); ctx.moveTo(x - r * .42, y + r * .02); ctx.lineTo(x - r * .1, y + r * .4); ctx.lineTo(x + r * .48, y - r * .38); ctx.stroke(); }
  ctx.restore();
}
function pageNumber(ctx, n, side) { text(ctx, String(n).padStart(2, "0"), side === "L" ? 90 : PW - 90, PH - 70, `24px ${F_TYPE}`, MUTED, side === "L" ? "left" : "right", 3); }
function marker(ctx, x, y, w) { // orange highlighter swipe behind a link
  ctx.save(); ctx.translate(x, y); ctx.rotate(-0.012); ctx.fillStyle = "rgba(255,150,50,.72)"; ctx.fillRect(-10, -38, w + 20, 52); ctx.restore();
}
function fitTitle(ctx, str, maxW, maxLines, cap = 150) {
  for (let size = cap; size >= 66; size -= 6) {
    ctx.font = `${size}px ${F_HAND}`;
    const lines = wrap(ctx, str, maxW);
    if (lines.length <= maxLines && lines.every((l) => ctx.measureText(l).width <= maxW)) return { size, lines };
  }
  ctx.font = `66px ${F_HAND}`; return { size: 66, lines: wrap(ctx, str, maxW).slice(0, maxLines) };
}

// ---- collage items: each is a sprite (own canvas, shadow baked in) that can be picked up and moved
let A = {}; // preloaded scrapbook images
const BLUE = "#bcd6e6", BLUE_GRID = "rgba(255,255,255,.6)", PINK = "#f08fb8", PAD = 46;
function sprite(w, h, draw, holo = false) { // draw(ctx, withShadow) paints around the centre (0,0)
  const c = document.createElement("canvas"); c.width = Math.ceil((w + 2 * PAD) * K); c.height = Math.ceil((h + 2 * PAD) * K);
  const go = (cv, sh) => { const x = cv.getContext("2d"); x.scale(K, K); x.translate(cv.width / K / 2, cv.height / K / 2); draw(x, sh); return x; };
  go(c, true);
  let mask = null; // the sticker's silhouette, used by the holographic shader
  if (holo) { mask = document.createElement("canvas"); mask.width = c.width; mask.height = c.height; const m = go(mask, false); m.setTransform(1, 0, 0, 1, 0, 0); m.globalCompositeOperation = "source-in"; m.fillStyle = "#fff"; m.fillRect(0, 0, mask.width, mask.height); }
  return { c, mask, w, h };
}
const shade = (ctx, on, blur = 18, dy = 8, a = .3) => { if (on) { ctx.shadowColor = `rgba(41,28,18,${a})`; ctx.shadowBlur = blur; ctx.shadowOffsetY = dy; } };
const mkImg = (im, w, holo) => { if (!im) return null; const h = w * im.naturalHeight / im.naturalWidth; return sprite(w, h, (x, sh) => { shade(x, sh); x.drawImage(im, -w / 2, -h / 2, w, h); }, holo); };
const mkTape = (w) => { if (!A.tape) return null; const th = w * A.tape.naturalWidth / A.tape.naturalHeight; return sprite(w, th, (x, sh) => { shade(x, sh, 6, 3, .25); x.rotate(Math.PI / 2); x.drawImage(A.tape, -th / 2, -w / 2, th, w); }); };
const mkNote = (w, h, content) => sprite(w, h, (x, sh) => { // blue graph-paper note with a zig-zag top edge (reference 2)
  x.translate(-w / 2, -h / 2); shade(x, sh, 22, 12, .28);
  x.fillStyle = BLUE; x.beginPath(); x.moveTo(0, 14);
  for (let i = 0; i < w; i += 28) { x.lineTo(i, 0); x.lineTo(i + 14, 0); x.lineTo(i + 14, 14); x.lineTo(Math.min(i + 28, w), 14); }
  x.lineTo(w, h); x.lineTo(0, h); x.closePath(); x.fill(); x.shadowColor = "transparent";
  x.save(); x.clip(); x.strokeStyle = BLUE_GRID; x.lineWidth = 1.6;
  for (let gx = 0; gx < w; gx += 30) { x.beginPath(); x.moveTo(gx, 0); x.lineTo(gx, h); x.stroke(); }
  for (let gy = 14; gy < h; gy += 30) { x.beginPath(); x.moveTo(0, gy); x.lineTo(w, gy); x.stroke(); }
  x.restore(); content?.(x);
});
const mkStar = (r, color) => sprite(2 * r, 2 * r, (x, sh) => { shade(x, sh, 10, 5, .25); x.fillStyle = color; x.beginPath(); for (let i = 0; i < 16; i++) { const rr = i % 2 ? r * .42 : r, a = i * Math.PI / 8; x.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); } x.closePath(); x.fill(); }, true);
const mkStamp = (w, label) => { const h = w * 1.15; return sprite(w, h, (x, sh) => {
  shade(x, sh, 10, 6, .25); x.fillStyle = "#f3e4d6"; x.fillRect(-w / 2, -h / 2, w, h); x.shadowColor = "transparent";
  x.globalCompositeOperation = "destination-out";
  for (let i = 0; i <= 8; i++) for (const [px, py] of [[-w / 2 + i * w / 8, -h / 2], [-w / 2 + i * w / 8, h / 2], [-w / 2, -h / 2 + i * h / 8], [w / 2, -h / 2 + i * h / 8]]) { x.beginPath(); x.arc(px, py, 6, 0, 6.3); x.fill(); }
  x.globalCompositeOperation = "source-over"; x.fillStyle = "#e8b9a8"; x.strokeStyle = "#c98f7c"; x.lineWidth = 3; x.fillRect(-w / 2 + 14, -h / 2 + 14, w - 28, h - 28); x.strokeRect(-w / 2 + 14, -h / 2 + 14, w - 28, h - 28);
  text(x, label, 0, w * .16, `${w * .46}px ${F_HAND}`, "#8c4a3c", "center"); }); };
const mkPrint = (im, w, h) => { const cw = w + 36, ch = h + 36 + 44; return sprite(cw, ch, (x, sh) => { // a polaroid: thicker bottom border
  shade(x, sh, 40, 24, .4); x.fillStyle = "#fff"; x.fillRect(-cw / 2, -ch / 2, cw, ch); x.shadowColor = "transparent";
  if (im) x.drawImage(im, -w / 2, -ch / 2 + 18, w, h);
  else { x.setLineDash([16, 14]); x.lineWidth = 4; x.strokeStyle = "rgba(43,36,32,.5)"; x.strokeRect(-w / 2, -ch / 2 + 18, w, h); x.setLineDash([]); text(x, t("quests.soon"), 0, -ch / 2 + 18 + h / 2 + 28, `84px ${F_HAND}`, MUTED, "center"); } }); };
function item(sp, x, y, rot = 0, action = null) { return sp ? { sp, x, y, rot, base: rot, s: 1, action } : null; }
const place = (p, ...its) => { p.items.push(...its.filter(Boolean)); };
function noteArrow(ctx, x1, y1, x2, y2, bend = -60) { // hand-drawn curved arrow
  ctx.save(); ctx.strokeStyle = INK; ctx.lineWidth = 3.5; ctx.lineCap = "round"; ctx.lineJoin = "round";
  const cx = (x1 + x2) / 2 + bend, cy = (y1 + y2) / 2 + bend / 2; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.quadraticCurveTo(cx, cy, x2, y2); ctx.stroke();
  const a = Math.atan2(y2 - cy, x2 - cx); ctx.beginPath(); ctx.moveTo(x2 - 24 * Math.cos(a - .5), y2 - 24 * Math.sin(a - .5)); ctx.lineTo(x2, y2); ctx.lineTo(x2 - 24 * Math.cos(a + .5), y2 - 24 * Math.sin(a + .5)); ctx.stroke(); ctx.restore();
}
function header(ctx, left, right) { // the running header of a diary page: small caps, a hair rule
  const y = 118; text(ctx, left, 90, y, `22px ${F_TYPE}`, INK, "left", 3); text(ctx, right, PW - 90, y, `22px ${F_TYPE}`, INK, "right", 3);
  ctx.fillStyle = "rgba(43,36,32,.35)"; ctx.fillRect(90, y + 22, PW - 180, 2);
}
const NO = (q, i) => String(q.ordre ?? i + 1).padStart(2, "0");

function coverLeft(n, pageNo) {
  const p = newPage(), { ctx } = p; paper(ctx, "L");
  header(ctx, "SHAIBA IMANE", `${t("quests.kicker")}${n}${t("quests.kickerAfter")}`.toUpperCase());
  ctx.font = `270px ${F_HAND}`;
  const size = Math.min(225, 270 * 820 / Math.max(ctx.measureText("Side").width, ctx.measureText("quests").width));
  text(ctx, "Side", 80, 230 + size * .95, `${size}px ${F_HAND}`);
  text(ctx, "quests", 80, 230 + size * 1.75, `${size}px ${F_HAND}`);
  ctx.save(); ctx.translate(90, 230 + size * 1.98); ctx.rotate(-0.035); ctx.fillStyle = BRICK; ctx.beginPath(); ctx.roundRect(0, 0, 150, 12, 6); ctx.fill(); ctx.restore();
  let y = 230 + size * 1.98 + 100; ctx.font = `54px ${F_HAND}`;
  for (const line of wrap(ctx, t("quests.noteText"), 780)) { text(ctx, line, 90, y, `54px ${F_HAND}`); y += 66; }
  text(ctx, t("quests.noteSub").toUpperCase(), 90, y + 30, `24px ${F_TYPE}`, MUTED, "left", 3);
  pageNumber(ctx, pageNo, "L");
  const legend = mkNote(520, 190, (x) => ["done", "in-progress", "next"].forEach((st, i) => { const yy = 70 + i * 44; statusIcon(x, 40, yy - 9, 15, st); text(x, STATUS_LABEL[st], 72, yy, `26px ${F_TYPE}`); }));
  place(p, item(legend, 350, 1135, -0.02), item(mkTape(130), 350, 1050, 0.12), item(mkStar(78, PINK), 830, 330, .2), item(mkStar(34, YELLOW), 885, 250, -.3));
  return p;
}
function contentsRight(quests, goTo, pageNo) {
  const p = newPage(), { ctx } = p; paper(ctx, "R");
  header(ctx, t("quests.contents").toUpperCase(), "NO. 00");
  text(ctx, t("quests.contents"), 120, 290, `130px ${F_HAND}`);
  ctx.save(); ctx.translate(120, 330); ctx.rotate(-0.02); ctx.fillStyle = BRICK; ctx.beginPath(); ctx.roundRect(0, 0, 110, 11, 6); ctx.fill(); ctx.restore();
  const top = 400, rowH = Math.min(130, (1030 - top) / Math.max(quests.length, 1));
  quests.forEach((q, i) => {
    const y = top + i * rowH, st = STATUS_LABEL[q.statut] ? q.statut : "in-progress";
    text(ctx, `[${NO(q, i)}]`, 120, y + rowH * .58, `27px ${F_TYPE}`, MUTED);
    let size = 68; ctx.font = `${size}px ${F_HAND}`;
    while (ctx.measureText(q.titre).width > 540 && size > 36) { size -= 4; ctx.font = `${size}px ${F_HAND}`; }
    text(ctx, q.titre, 235, y + rowH * .62, `${size}px ${F_HAND}`);
    statusIcon(ctx, 860, y + rowH * .5, 19, st);
    ctx.save(); ctx.strokeStyle = "rgba(43,36,32,.28)"; ctx.lineWidth = 2; ctx.setLineDash([10, 9]); ctx.beginPath(); ctx.moveTo(120, y + rowH); ctx.lineTo(PW - 100, y + rowH); ctx.stroke(); ctx.restore();
    p.regions.push({ x: 100, y, w: 800, h: rowH, go: goTo(i) });
  });
  text(ctx, t("quests.turn"), 300, 1170, `22px ${F_TYPE}`, MUTED, "left", 1); noteArrow(ctx, 640, 1200, 760, 1190, 20);
  pageNumber(ctx, pageNo, "R");
  place(p, item(mkImg(A.star, 130, true), 810, 1120, .25), item(mkStamp(110, "?"), 190, 1160, -.1));
  return p;
}
function questLeft(q, im, idx, pageNo) {
  const p = newPage(), { ctx } = p; paper(ctx, "L");
  const st = STATUS_LABEL[q.statut] ? q.statut : "in-progress";
  header(ctx, `SIDE QUEST · ${NO(q, idx)}`, q.titre.toUpperCase().slice(0, 26));
  text(ctx, STATUS_LABEL[st], 740, 1010, `46px ${F_HAND}`, INK, "center"); noteArrow(ctx, 760, 1030, 790, 940, 50);
  pageNumber(ctx, pageNo, "L");
  const tools = q.outils || [], nh = Math.max(190, 130 + Math.ceil(tools.length / 2) * 50);
  const toolsNote = mkNote(560, nh, (x) => { text(x, "Tools:", 40, 78, `44px ${F_HAND}`, INK); tools.forEach((tool, i) => text(x, tool, 40 + (i % 2) * 260, 130 + Math.floor(i / 2) * 50, `30px ${F_TYPE}`, INK)); });
  const cx = 500, cy = 560, pw = 800, ph = 640;
  place(p, item(mkImg([A.scrapCream, A.scrapPink, A.scrapGreen][idx % 3], 880), cx + 40, cy + 30, 0.05),
    item(mkPrint(im, pw, ph), cx, cy + 22, -0.022),
    item(mkTape(190), cx - 40, cy - 330, 0.1),
    item(toolsNote, 390, 1040 + nh / 2 - 100, 0.025), item(mkTape(120), 390, 1042, -0.08),
    item(mkImg(A.star, 150, true), 790, 880, .25), item(mkStar(54, PINK), 150, 905, -.2));
  return p;
}
function questRight(q, idx, pageNo) {
  const p = newPage(), { ctx } = p; paper(ctx, "R");
  const st = STATUS_LABEL[q.statut] ? q.statut : "in-progress";
  header(ctx, STATUS_LABEL[st].toUpperCase(), `NO. ${NO(q, idx)}`);
  const { size, lines } = fitTitle(ctx, q.titre, 780, 3, 118);
  let y = 150 + size * 1.25;
  for (const line of lines) { text(ctx, line, 115, y, `${size}px ${F_HAND}`); y += size * 1.0; }
  ctx.save(); ctx.translate(120, y - size * .45); ctx.rotate(-0.025); ctx.fillStyle = BRICK; ctx.beginPath(); ctx.roundRect(0, 0, 120, 11, 6); ctx.fill(); ctx.restore();
  y += size * .55; statusIcon(ctx, 138, y, 18, st);
  text(ctx, STATUS_LABEL[st], 172, y + 9, `28px ${F_TYPE}`, INK);
  y += 85; ctx.font = `33px ${F_TYPE}`;
  const all = wrap(ctx, q.description, 780), room = Math.max(2, Math.floor((985 - y) / 52)), shown = all.slice(0, room);
  if (all.length > room) shown[room - 1] = shown[room - 1].replace(/\s*\S*$/, "") + "…";
  for (const line of shown) { text(ctx, line, 120, y, `33px ${F_TYPE}`); y += 52; }
  const live = q.lien && st !== "next", full = q.slug ? `quest.html?q=${encodeURIComponent(q.slug)}` : null;
  if (live && full) { ctx.font = `28px ${F_TYPE}`; const lab = t("quests.full"), lw = ctx.measureText(lab).width; text(ctx, lab, 120, 1250, `28px ${F_TYPE}`); ctx.fillStyle = INK; ctx.fillRect(120, 1258, lw, 3); p.regions.push({ x: 100, y: 1215, w: lw + 40, h: 60, href: full }); }
  pageNumber(ctx, pageNo, "R");
  if (live || full) { // the call to action is a taped note: tap it to follow the link, or drag it away
    const label = live ? t("quests.view") : t("quests.full"), nw = 600, nh = 200;
    const note = mkNote(nw, nh, (x) => { x.font = `62px ${F_HAND}`; wrap(x, label, nw - 80).forEach((l, i) => text(x, l, nw / 2, 100 + i * 66, `62px ${F_HAND}`, INK, "center")); });
    place(p, item(note, 550, 1110, -0.03, live ? { ext: q.lien } : { href: full }), item(mkTape(130), 550, 1016, 0.06));
  }
  place(p, item(mkStar(46, YELLOW), 880, 270, .3));
  return p;
}
function blankPage() { const p = newPage(); paper(p.ctx, "R"); compose(p); return p; }

// ---------------------------------------------------------------- WebGL: the notebook and the turning sheet
const H = PH / PW, M = 1.16, N = 40; // page height / width, margin around the book in the canvas, strips in the sheet
let gl = null, progs = {}, holoBuf = null, quad = null, sheetBuf = null, sheetData = null, blankTex = null;

function compile(vs, fs) {
  const mk = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
  const p = gl.createProgram(); gl.attachShader(p, mk(gl.VERTEX_SHADER, vs)); gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const u = {}; const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) { const name = gl.getActiveUniform(p, i).name; u[name] = gl.getUniformLocation(p, name); }
  return { p, u };
}
function initGL() {
  gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: true });
  if (!gl) return false;
  const head = "#version 300 es\nprecision highp float;\n";
  progs.base = compile(head + `in vec2 aA; uniform vec2 uScale, uPivot; uniform float uX0, uX1, uH; out vec2 vUV; out float vX;
    void main(){ float x = mix(uX0, uX1, aA.x); float y = (0.5 - aA.y) * uH; vUV = aA; vX = x; gl_Position = vec4((vec2(x, y) - vec2(uPivot.x, 0.0)) * uScale, 0.0, 1.0); }`,
  head + `uniform sampler2D uTex; uniform float uSide, uTip, uAmt; in vec2 vUV; in float vX; out vec4 o;
    void main(){ vec4 c = texture(uTex, vUV); float m = 0.0;
      if (uSide > 0.0) { if (uTip > 0.0) m = step(0.0, vX) * (1.0 - smoothstep(uTip - 0.15, uTip + 0.45, vX)); }
      else { if (uTip < 0.0) m = step(vX, 0.0) * smoothstep(uTip - 0.45, uTip + 0.15, vX); }
      c.rgb *= 1.0 - uAmt * m * 0.5; o = vec4(c.rgb, 1.0); }`);
  progs.sheet = compile(head + `in vec2 aXZ; in float aY; in float aS; in float aPsi; uniform vec2 uScale, uPivot; uniform float uH; out float vS; out float vV; out float vPsi;
    void main(){ float pf = 1.0 / (1.0 - 0.22 * aXZ.y); vec2 p = (vec2(aXZ.x, aY) - vec2(uPivot.x, 0.0)) * pf; gl_Position = vec4(p * uScale, 0.0, 1.0); vS = aS; vV = 0.5 - aY / uH; vPsi = aPsi; }`,
  head + `uniform sampler2D uFront, uBack; in float vS; in float vV; in float vPsi; out vec4 o;
    void main(){ bool front = cos(vPsi) > 0.0; vec4 cf = texture(uFront, vec2(vS, vV)); vec4 cb = texture(uBack, vec2(1.0 - vS, vV));
      vec4 c = front ? cf : cb; vec2 n = vec2(-sin(vPsi), cos(vPsi)); if (!front) n = -n;
      float l = dot(n, normalize(vec2(-0.45, 0.9))); float shade = 0.8 + 0.24 * l; shade *= mix(0.9, 1.0, smoothstep(0.0, 0.1, vS));
      float spec = pow(max(l, 0.0), 14.0) * 0.07; o = vec4(c.rgb * shade + spec, 1.0); }`);
  progs.holo = compile(head + `in vec2 aW; in vec2 aUV; uniform vec2 uScale, uPivot; out vec2 vUV; out vec2 vW;
    void main(){ vUV = aUV; vW = aW; gl_Position = vec4((aW - vec2(uPivot.x, 0.0)) * uScale, 0.0, 1.0); }`,
  head + `uniform sampler2D uMask; uniform vec2 uMouse; uniform float uTime, uStr; in vec2 vUV; in vec2 vW; out vec4 o;
    float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    vec3 rainbow(float t){ return 0.5 + 0.5 * cos(6.28318 * (t + vec3(0.0, 0.33, 0.67))); }
    void main(){ float a = texture(uMask, vUV).a; if (a < 0.01) { o = vec4(0.0); return; }
      vec2 d = vW - uMouse; float r = length(d); float glow = exp(-r * 3.2);
      float t = dot(vW, vec2(1.15, 0.7)) + uTime * 0.05 + r * 0.9 + 0.12 * sin(vW.x * 18.0 + vW.y * 11.0);
      float al = a * uStr * (0.34 + 0.36 * glow);
      float g = hash(floor(vW * 320.0) + floor(uTime * 9.0)); float sp = smoothstep(0.988, 1.0, g) * (0.25 + glow) * a * uStr;
      float band = smoothstep(0.05, 0.0, abs(fract(dot(vW, vec2(0.9, 0.5)) * 2.0 - uMouse.x * 0.7) - 0.5)) * 0.22 * a * uStr;
      o = vec4(rainbow(t) * al + vec3(sp + band), al + sp * 0.6 + band * 0.5); }`);
  holoBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, holoBuf); gl.bufferData(gl.ARRAY_BUFFER, 16 * 4, gl.DYNAMIC_DRAW);
  // unit quad for the two static pages
  quad = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
  sheetData = new Float32Array((N + 1) * 2 * 5); sheetBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, sheetBuf); gl.bufferData(gl.ARRAY_BUFFER, sheetData.byteLength, gl.DYNAMIC_DRAW);
  gl.clearColor(0, 0, 0, 0);
  return true;
}
function makeTexture(source) {
  const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const ext = gl.getExtension("EXT_texture_filter_anisotropic"); if (ext) gl.texParameterf(gl.TEXTURE_2D, ext.TEXTURE_MAX_ANISOTROPY_EXT, 4);
  return tex;
}

function updateTexture(j) { gl.bindTexture(gl.TEXTURE_2D, textures[j]); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, pages[j].c); gl.generateMipmap(gl.TEXTURE_2D); }

// ---------------------------------------------------------------- state
let pages = [], textures = [], quests = [];
let mouse = [9, 9], hover = false, holoLive = false;
const dirtyPages = new Set();
let single = false, pos = 0, dirty = true, scheduled = false, anim = null, drag = null, wheelTimer = 0, interacted = false;
const nPos = () => single ? pages.length : pages.length / 2;
const pageToPos = (j) => single ? j : Math.floor(j / 2);
const split = (p) => { const n = nPos(); return p >= n - 1 ? { k: n - 2, t: 1 } : { k: Math.floor(p), t: p - Math.floor(p) }; };

function sheetGeometry(t) { // the page is a strip hinged on the spine; its outer edge leads the turn so it curls
  const phi = Math.PI * t, bend = 0.8 * Math.sin(Math.PI * t);
  let x = 0, z = 0, tip = 1;
  for (let i = 0; i <= N; i++) {
    const s = i / N, psi = Math.min(Math.PI, Math.max(0, phi + bend * Math.pow(s, 1.25)));
    if (i > 0) { x += Math.cos(psi) / N; z += Math.sin(psi) / N; }
    tip = x;
    for (let side = 0; side < 2; side++) {
      const o = (i * 2 + side) * 5;
      sheetData[o] = x; sheetData[o + 1] = z; sheetData[o + 2] = side ? -H / 2 : H / 2; sheetData[o + 3] = s; sheetData[o + 4] = psi;
    }
  }
  return tip;
}
function draw() {
  if (!gl || !textures.length) return;
  const { k, t: tt } = split(pos);
  const front = single ? textures[k] : textures[2 * k + 1], back = single ? blankTex : textures[2 * k + 2];
  const baseR = single ? textures[k + 1] : textures[2 * k + 3], baseL = single ? null : textures[2 * k];
  const tip = sheetGeometry(tt), amt = Math.sin(Math.PI * tt) * 0.95;
  const halfW = single ? 0.5 : 1, scale = [1 / (M * halfW), 1 / (M * H / 2)], pivot = [single ? 0.5 : 0, 0];
  gl.viewport(0, 0, canvas.width, canvas.height); gl.clear(gl.COLOR_BUFFER_BIT);
  // static pages
  let pr = progs.base; gl.useProgram(pr.p);
  gl.bindBuffer(gl.ARRAY_BUFFER, quad); const aA = gl.getAttribLocation(pr.p, "aA"); gl.enableVertexAttribArray(aA); gl.vertexAttribPointer(aA, 2, gl.FLOAT, false, 0, 0);
  gl.uniform2fv(pr.u.uScale, scale); gl.uniform2fv(pr.u.uPivot, pivot); gl.uniform1f(pr.u.uH, H); gl.uniform1i(pr.u.uTex, 0); gl.uniform1f(pr.u.uTip, tip); gl.uniform1f(pr.u.uAmt, amt);
  const page = (tex, x0, x1, side) => { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1f(pr.u.uX0, x0); gl.uniform1f(pr.u.uX1, x1); gl.uniform1f(pr.u.uSide, side); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); };
  if (baseL) page(baseL, -1, 0, -1);
  page(baseR, 0, 1, 1);
  // the turning sheet
  pr = progs.sheet; gl.useProgram(pr.p);
  gl.bindBuffer(gl.ARRAY_BUFFER, sheetBuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, sheetData);
  const loc = (n) => gl.getAttribLocation(pr.p, n), stride = 20;
  gl.enableVertexAttribArray(loc("aXZ")); gl.vertexAttribPointer(loc("aXZ"), 2, gl.FLOAT, false, stride, 0);
  gl.enableVertexAttribArray(loc("aY")); gl.vertexAttribPointer(loc("aY"), 1, gl.FLOAT, false, stride, 8);
  gl.enableVertexAttribArray(loc("aS")); gl.vertexAttribPointer(loc("aS"), 1, gl.FLOAT, false, stride, 12);
  gl.enableVertexAttribArray(loc("aPsi")); gl.vertexAttribPointer(loc("aPsi"), 1, gl.FLOAT, false, stride, 16);
  gl.uniform2fv(pr.u.uScale, scale); gl.uniform2fv(pr.u.uPivot, pivot); gl.uniform1f(pr.u.uH, H);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, front); gl.uniform1i(pr.u.uFront, 0);
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, back); gl.uniform1i(pr.u.uBack, 1);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, (N + 1) * 2);
  // holographic shimmer on the stickers, only while the spread is at rest
  const strength = 1 - Math.min(1, Math.min(tt, 1 - tt) / 0.05); holoLive = strength > 0.01;
  if (holoLive) drawHolo(strength, scale, pivot);
}
function visiblePages() { const s = Math.round(pos); return single ? [{ pg: pages[s], j: s, side: "R" }] : [{ pg: pages[2 * s], j: 2 * s, side: "L" }, { pg: pages[2 * s + 1], j: 2 * s + 1, side: "R" }]; }
function drawHolo(strength, scale, pivot) {
  const pr = progs.holo; gl.useProgram(pr.p); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.bindBuffer(gl.ARRAY_BUFFER, holoBuf);
  const aW = gl.getAttribLocation(pr.p, "aW"), aUV = gl.getAttribLocation(pr.p, "aUV");
  gl.enableVertexAttribArray(aW); gl.vertexAttribPointer(aW, 2, gl.FLOAT, false, 16, 0); gl.enableVertexAttribArray(aUV); gl.vertexAttribPointer(aUV, 2, gl.FLOAT, false, 16, 8);
  gl.uniform2fv(pr.u.uScale, scale); gl.uniform2fv(pr.u.uPivot, pivot); gl.uniform2fv(pr.u.uMouse, mouse); gl.uniform1f(pr.u.uTime, performance.now() / 1000); gl.uniform1f(pr.u.uStr, strength * (hover ? 1 : 0.55)); gl.uniform1i(pr.u.uMask, 0);
  const verts = new Float32Array(16);
  for (const { pg, side } of visiblePages()) for (const it of pg?.items || []) {
    if (!it.sp.mask) continue;
    it.sp.maskTex ||= makeTexture(it.sp.mask);
    const sw = it.sp.c.width / K / 2 * it.s, sh = it.sp.c.height / K / 2 * it.s, c = Math.cos(it.rot), sn = Math.sin(it.rot);
    [[-sw, -sh, 0, 0], [sw, -sh, 1, 0], [-sw, sh, 0, 1], [sw, sh, 1, 1]].forEach(([lx, ly, u, v], i) => {
      const px = it.x + lx * c - ly * sn, py = it.y + lx * sn + ly * c;
      verts.set([side === "L" ? px / PW - 1 : px / PW, (0.5 - py / PH) * H, u, v], i * 4);
    });
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, verts); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, it.sp.maskTex); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
  gl.disable(gl.BLEND);
}
function schedule() { dirty = true; if (!scheduled) { scheduled = true; requestAnimationFrame(frame); } }
function frame(now) {
  scheduled = false;
  if (anim) {
    const u = Math.min(1, (now - anim.t0) / anim.dur), e = u < .5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
    pos = anim.from + (anim.to - anim.from) * e;
    if (u >= 1) { pos = anim.to; const done = anim.done; anim = null; done?.(); }
  }
  for (const j of dirtyPages) { compose(pages[j]); updateTexture(j); } dirtyPages.clear();
  draw(); dirty = false; updateUI();
  if (anim || (hover && holoLive)) schedule();
}
function animateTo(to, dur, done, silent) {
  to = Math.max(0, Math.min(nPos() - 1, to));
  if (Math.abs(to - pos) < 1e-4) { pos = to; schedule(); done?.(); return; }
  if (!silent && Math.abs(pos - Math.round(pos)) < 1e-3) play("paper"); // sound when a turn starts from rest
  anim = { from: pos, to, t0: performance.now(), dur: reduceMotion ? 1 : dur ?? 520 + 380 * Math.abs(to - pos), done };
  schedule();
}
const goPos = (to) => { interacted = true; hint.classList.add("is-gone"); animateTo(to); };
const next = () => goPos(Math.floor(pos + 1e-3) + 1), prev = () => goPos(Math.ceil(pos - 1e-3) - 1);
const goToPage = (j) => goPos(pageToPos(j));

function updateUI() {
  const n = nPos(), cur = Math.round(pos);
  counter.textContent = `${String(cur + 1).padStart(2, "0")} / ${String(n).padStart(2, "0")}`;
  tabsEl.querySelectorAll(".cn__tab").forEach((b, i) => b.classList.toggle("is-active", !single && cur === i + 1));
  btnPrev.disabled = pos <= 0.001; btnNext.disabled = pos >= n - 1 - 0.001;
}

// ---------------------------------------------------------------- layout
function layout() {
  const vw = innerWidth, vh = innerHeight, wasSingle = single, cur = single ? Math.round(pos) : 2 * Math.round(pos);
  single = vw < 760 || vw / vh < 0.95;
  const a = single ? 0.75 : 1.5, availH = Math.max(260, vh - (vw < 640 ? 250 : 262));
  const bh = Math.min(availH, (vw * (single ? 0.9 : 0.95)) / a), bw = bh * a;
  root.classList.toggle("is-single", single);
  root.style.setProperty("--bw", `${bw}px`); root.style.setProperty("--bh", `${bh}px`);
  root.style.setProperty("--cw", `${bw * M}px`); root.style.setProperty("--ch", `${bh * M}px`);
  root.style.setProperty("--sx", "0px");
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(bw * M * dpr); canvas.height = Math.round(bh * M * dpr);
  if (pages.length && wasSingle !== single) pos = pageToPos(cur);
  schedule();
}

// ---------------------------------------------------------------- input
function pageAt(cx, cy) { // which page and which point of it (in 1000×1333 page units) is under the pointer
  const r = book.getBoundingClientRect(), px = (cx - r.left) / r.width, py = (cy - r.top) / r.height;
  if (px < 0 || px > 1 || py < 0 || py > 1) return null;
  const s = Math.round(pos);
  if (single) return { j: s, x: px * PW, y: py * PH, px };
  const right = px >= 0.5;
  return { j: 2 * s + (right ? 1 : 0), x: (right ? (px - 0.5) * 2 : px * 2) * PW, y: py * PH, px };
}
const regionAt = (hit) => hit && pages[hit.j]?.regions.find((r) => hit.x >= r.x && hit.x <= r.x + r.w && hit.y >= r.y && hit.y <= r.y + r.h);

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
function itemAtPoint(hit) { // topmost collage item under the pointer (items are drawn in array order)
  const pg = pages[hit.j]; if (!pg) return null;
  for (let i = pg.items.length - 1; i >= 0; i--) {
    const it = pg.items[i], dx = hit.x - it.x, dy = hit.y - it.y, c = Math.cos(it.rot), sn = Math.sin(it.rot);
    const lx = dx * c + dy * sn, ly = -dx * sn + dy * c;
    if (Math.abs(lx) <= it.sp.w / 2 * it.s && Math.abs(ly) <= it.sp.h / 2 * it.s) return it;
  }
  return null;
}
const atRest = () => !anim && Math.abs(pos - Math.round(pos)) < 1e-3;
function trackMouse(e) { const r = book.getBoundingClientRect(), px = (e.clientX - r.left) / r.width, py = (e.clientY - r.top) / r.height; mouse = [single ? px : px * 2 - 1, (0.5 - py) * H]; if (!hover) { hover = true; schedule(); } }
canvas.addEventListener("pointerleave", () => { hover = false; mouse = [9, 9]; schedule(); });

canvas.addEventListener("pointerdown", (e) => {
  if (e.button > 0 || e.target !== canvas) return;
  const hit = pageAt(e.clientX, e.clientY); if (!hit) return;
  anim = null; interacted = true;
  const grab = atRest() ? itemAtPoint(hit) : null;
  if (grab) { // pick up a piece of the collage
    const pg = pages[hit.j]; pg.items.splice(pg.items.indexOf(grab), 1); pg.items.push(grab); grab.s = 1.05;
    drag = { type: "item", id: e.pointerId, x0: e.clientX, y0: e.clientY, moved: false, j: hit.j, it: grab, ox: grab.x - hit.x, oy: grab.y - hit.y, lastX: hit.x };
    dirtyPages.add(hit.j); canvas.setPointerCapture(e.pointerId); hint.classList.add("is-gone"); play("paper"); schedule(); return;
  }
  const dir = single ? (hit.px > 0.45 ? 1 : -1) : (hit.px >= 0.5 ? 1 : -1);
  drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, start: pos, dir, moved: false, v: 0, lastX: e.clientX, lastT: e.timeStamp, hit };
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener("pointermove", (e) => {
  trackMouse(e);
  if (!drag) {
    const hit = pageAt(e.clientX, e.clientY), it = hit && atRest() ? itemAtPoint(hit) : null;
    canvas.classList.toggle("is-item", !!it); canvas.classList.toggle("is-link", !!(it?.action || regionAt(hit)));
    return;
  }
  if (e.pointerId !== drag.id) return;
  if (drag.type === "item") { // carry the item; it tilts a little with the movement
    const r = book.getBoundingClientRect(), px = (e.clientX - r.left) / r.width, py = (e.clientY - r.top) / r.height;
    const x = single ? px * PW : (drag.j % 2 ? (px - 0.5) * 2 * PW : px * 2 * PW), y = py * PH, it = drag.it;
    if (!drag.moved && Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) > 5) { drag.moved = true; canvas.classList.add("is-dragging"); }
    it.x = clamp(x + drag.ox, 0, PW); it.y = clamp(y + drag.oy, 0, PH);
    it.rot += (it.base + clamp((x - drag.lastX) * 0.006, -0.22, 0.22) - it.rot) * 0.35; drag.lastX = x;
    dirtyPages.add(drag.j); schedule(); return;
  }
  const dx = e.clientX - drag.x0;
  if (!drag.moved && Math.hypot(dx, e.clientY - drag.y0) > 7) { drag.moved = true; canvas.classList.add("is-dragging"); hint.classList.add("is-gone"); play("paper"); }
  if (!drag.moved) return;
  const span = book.getBoundingClientRect().width * (single ? 0.95 : 0.9), prog = (drag.dir > 0 ? -dx : dx) / span;
  const lo = Math.min(drag.start, drag.start + drag.dir), hi = Math.max(drag.start, drag.start + drag.dir);
  pos = Math.max(0, Math.min(nPos() - 1, Math.max(lo, Math.min(hi, drag.start + drag.dir * Math.max(0, prog)))));
  const dt = Math.max(1, e.timeStamp - drag.lastT); drag.v = drag.v * 0.6 + ((e.clientX - drag.lastX) / span * (drag.dir > 0 ? -1 : 1) / dt) * 0.4;
  drag.lastX = e.clientX; drag.lastT = e.timeStamp; schedule();
});
function runAction(r) { if (r.href) location.href = r.href; else if (r.ext) window.open(r.ext, "_blank", "noopener"); else if (r.go != null) goToPage(r.go); }
function release(e) {
  if (!drag || e.pointerId !== drag.id) return;
  const d = drag; drag = null; canvas.classList.remove("is-dragging");
  if (d.type === "item") { d.it.s = 1; d.it.rot = d.it.base; dirtyPages.add(d.j); schedule(); if (!d.moved && d.it.action && e.type === "pointerup") runAction(d.it.action); return; }
  if (!d.moved && e.type === "pointerup") { // a tap: follow a link, or turn the page on the pointer's side
    const r = regionAt(d.hit);
    if (r) { runAction(r); return; }
    d.dir > 0 ? next() : prev(); return;
  }
  const delta = Math.abs(pos - d.start), fast = d.v > 0.0012;
  animateTo(delta > 0.28 || fast ? d.start + d.dir : d.start);
}
canvas.addEventListener("pointerup", release); canvas.addEventListener("pointercancel", release);
canvas.addEventListener("wheel", (e) => {
  e.preventDefault(); interacted = true; hint.classList.add("is-gone"); anim = null;
  const d = (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) * 0.0016, n = nPos();
  const before = pos; pos = Math.max(0, Math.min(n - 1, pos + d)); if (pos !== before) schedule();
  clearTimeout(wheelTimer);
  wheelTimer = setTimeout(() => { const f = pos - Math.floor(pos); animateTo(d > 0 ? (f > 0.1 ? Math.ceil(pos) : Math.floor(pos)) : (f < 0.9 ? Math.floor(pos) : Math.ceil(pos))); }, 140);
}, { passive: false });
document.addEventListener("keydown", (e) => {
  if (e.altKey || e.ctrlKey || e.metaKey || !pages.length || ["INPUT", "TEXTAREA"].includes(e.target.tagName)) return;
  if (e.key === "ArrowRight" || e.key === "PageDown") { e.preventDefault(); next(); }
  else if (e.key === "ArrowLeft" || e.key === "PageUp") { e.preventDefault(); prev(); }
  else if (e.key === "Home") { e.preventDefault(); goPos(0); }
  else if (e.key === "End") { e.preventDefault(); goPos(nPos() - 1); }
});
btnNext.addEventListener("click", next); btnPrev.addEventListener("click", prev);
let resizeTimer; window.addEventListener("resize", () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(layout, 120); });

// ---------------------------------------------------------------- loading
const loadImage = (url) => new Promise((res) => { const i = new Image(); i.crossOrigin = "anonymous"; i.onload = () => res(i); i.onerror = () => res(null); i.src = url; });

function showMessage(title, text, retry) {
  message.replaceChildren();
  const a = document.createElement("p"); a.textContent = title; const b = document.createElement("p"); b.textContent = text; message.append(a, b);
  if (retry) { const btn = document.createElement("button"); btn.type = "button"; btn.className = "works__retry"; btn.textContent = t("works.retry"); btn.addEventListener("click", load, { once: true }); message.append(btn); }
  message.hidden = false;
}
function buildIndex() { // the same content as plain HTML
  indexList.replaceChildren(...quests.map((q) => {
    const li = document.createElement("li"), h = document.createElement("h2"), d = document.createElement("p"), l = document.createElement("p");
    h.textContent = `${q.titre} — ${STATUS_LABEL[q.statut] || STATUS_LABEL["in-progress"]}`; d.textContent = `${q.description || ""} ${(q.outils || []).join(", ")}`;
    if (q.slug) { const a = document.createElement("a"); a.href = `quest.html?q=${encodeURIComponent(q.slug)}`; a.textContent = t("quests.full"); l.append(a); }
    if (q.lien && q.statut !== "next") { const a = document.createElement("a"); a.href = q.lien; a.target = "_blank"; a.rel = "noopener"; a.textContent = t("quests.view"); a.setAttribute("aria-label", t("quests.viewAria", { t: q.titre })); l.append(a); }
    li.append(h, d, l); return li;
  }));
}

async function load() {
  status.textContent = t("quests.loading"); message.hidden = true;
  try {
    quests = await sanityQuery(QUERY);
    const demo = parseInt(new URLSearchParams(location.search).get("demo"), 10); // preview: quests.html?demo=4
    if (!quests.length && demo > 0) { const st = ["done", "in-progress", "next"]; quests = Array.from({ length: demo }, (_, i) => ({ _id: `d${i}`, slug: `demo-${i}`, titre: `Experiment ${i + 1}`, ordre: i + 1, statut: st[i % 3], description: "Placeholder — add your quests in Sanity.", outils: ["GSAP", "WebGL"] })); }
    if (!quests.length) { showMessage(t("quests.emptyTitle"), t("quests.emptyText")); status.textContent = t("quests.empty"); return; }
    buildIndex();
    if (!initGL()) { root.classList.add("is-nogl"); status.textContent = ""; return; } // no WebGL: the HTML list is the page
    await Promise.all([document.fonts.load(`40px "i eat crayons"`), document.fonts.load(`30px "Tox Typewriter"`), document.fonts.ready]);
    A = { tape: await loadImage("assets/img/quests/tape-kraft-5.webp"), star: await loadImage("assets/img/quests/star-chrome-l.webp"), scrapCream: await loadImage("assets/img/quests/scrap-cream.webp"), scrapPink: await loadImage("assets/img/quests/scrap-pink.webp"), scrapGreen: await loadImage("assets/img/quests/scrap-green.webp") };
    const imgs = await Promise.all(quests.map((q) => q.apercu?.url && q.statut !== "next" ? loadImage(q.apercu.ext === "gif" ? q.apercu.url : imageUrl(q.apercu, { width: 900, height: 720 })) : null));
    const n = quests.length, built = [coverLeft(n, 1), contentsRight(quests, (i) => 2 + 2 * i, 2)];
    quests.forEach((q, i) => { built.push(questLeft(q, imgs[i], i, 3 + 2 * i), questRight(q, i, 4 + 2 * i)); });
    built.forEach(compose); pages = built; textures = built.map((p) => makeTexture(p.c));
    blankTex = makeTexture(blankPage().c);
    tabsEl.replaceChildren(...quests.map((q, i) => { const b = document.createElement("button"); b.type = "button"; b.className = "cn__tab"; b.textContent = NO(q, i); b.style.setProperty("--tab", TAB_COLORS[i % TAB_COLORS.length]); b.setAttribute("aria-label", q.titre); b.addEventListener("click", () => goPos(1 + i)); return b; }));
    status.textContent = ""; layout(); updateUI(); root.classList.add("is-ready");
    if (!reduceMotion) setTimeout(() => { if (!interacted && !anim) animateTo(0.1, 750, () => { if (!interacted) animateTo(0, 800, null, true); }, true); }, 1400); // a small peek: "this turns"
  } catch (err) {
    console.error("[quests] failed:", err);
    showMessage(t("quests.errorTitle"), t("works.checkConnection"), true); status.textContent = t("quests.error");
  }
}
initSoundToggle();
layout();
load();
