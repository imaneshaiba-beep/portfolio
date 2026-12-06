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
const btnClose = document.querySelector("[data-close]");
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
function sprite(w, h, draw) { // draw(ctx, withShadow) paints around the centre (0,0)
  const c = document.createElement("canvas"); c.width = Math.ceil((w + 2 * PAD) * K); c.height = Math.ceil((h + 2 * PAD) * K);
  const go = (cv, sh) => { const x = cv.getContext("2d"); x.scale(K, K); x.translate(cv.width / K / 2, cv.height / K / 2); draw(x, sh); return x; };
  go(c, true);
  return { c, w, h };
}
const shade = (ctx, on, blur = 18, dy = 8, a = .3) => { if (on) { ctx.shadowColor = `rgba(41,28,18,${a})`; ctx.shadowBlur = blur; ctx.shadowOffsetY = dy; } };
const mkImg = (im, w) => { if (!im) return null; const h = w * im.naturalHeight / im.naturalWidth; return sprite(w, h, (x, sh) => { shade(x, sh); x.drawImage(im, -w / 2, -h / 2, w, h); }); };
const mkTape = (w) => { if (!A.tape) return null; const th = w * A.tape.naturalWidth / A.tape.naturalHeight; return sprite(w, th, (x, sh) => { shade(x, sh, 6, 3, .25); x.rotate(Math.PI / 2); x.drawImage(A.tape, -th / 2, -w / 2, th, w); }); };
const mkPaper = (im, w, content) => { // a paper from the home page (kraft, lined, torn beige…) with writing on top
  if (!im) return null; const h = w * im.naturalHeight / im.naturalWidth;
  return sprite(w, h, (x, sh) => { shade(x, sh, 14, 8, .28); x.drawImage(im, -w / 2, -h / 2, w, h); x.shadowColor = "transparent"; x.translate(-w / 2, -h / 2); content?.(x, w, h); });
};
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

// ransom-note lettering, like the title of the home page: every letter cut from a different paper
const CHIPS = ["#c9d98a", "#f2b29b", "#f6d76d", "#f2c3d6", "#9fd1c7", "#fbf7ef", "#e9a07a", "#d9c7a3"];
const CHIP_FONTS = ['bold {s}px Georgia, "Times New Roman", serif', 'italic bold {s}px Georgia, serif', '{s}px "Arial Black", Impact, sans-serif', `{s}px ${F_TYPE}`, 'bold {s}px "Courier New", monospace'];
const CHIP_INKS = ["#2b2420", "#2b2420", "#c23b32", "#2b2420", "#fbf7ef", "#1f6f5c"];
function ransom(ctx, str, x, y, maxW, tile, seed = 3) { // returns the y of the next line
  let n = seed, rnd = () => { n = (n * 16807) % 2147483647; return n / 2147483647; };
  const words = String(str).toUpperCase().split(/\s+/), gap = tile * .07; let cx = x, cy = y;
  const wordW = (w) => w.length * (tile * .82 + gap);
  for (const w of words) {
    if (cx > x && cx + wordW(w) > x + maxW) { cx = x; cy += tile * 1.12; }
    for (const ch of w) {
      const cw = tile * (.7 + rnd() * .22), chh = tile * (.92 + rnd() * .16), bg = CHIPS[Math.floor(rnd() * CHIPS.length)];
      let ink = CHIP_INKS[Math.floor(rnd() * CHIP_INKS.length)]; if (bg === "#fbf7ef" && ink === "#fbf7ef") ink = "#2b2420";
      ctx.save(); ctx.translate(cx + cw / 2, cy + chh / 2); ctx.rotate((rnd() - .5) * .22);
      ctx.shadowColor = "rgba(41,28,18,.28)"; ctx.shadowBlur = 8; ctx.shadowOffsetY = 4; ctx.fillStyle = bg;
      ctx.beginPath(); ctx.moveTo(-cw / 2 + rnd() * 4, -chh / 2); ctx.lineTo(cw / 2, -chh / 2 + rnd() * 5); ctx.lineTo(cw / 2 - rnd() * 4, chh / 2); ctx.lineTo(-cw / 2, chh / 2 - rnd() * 5); ctx.closePath(); ctx.fill();
      ctx.shadowColor = "transparent"; ctx.fillStyle = ink; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.font = CHIP_FONTS[Math.floor(rnd() * CHIP_FONTS.length)].replace("{s}", Math.round(tile * .78)); ctx.fillText(ch, 0, tile * .04); ctx.restore();
      cx += cw + gap;
    }
    cx += tile * .35;
  }
  ctx.textBaseline = "alphabetic"; return cy + tile * 1.12;
}
function drawIm(ctx, im, x, y, w, rot = 0, shadow = true) { if (!im) return; const h = w * im.naturalHeight / im.naturalWidth; ctx.save(); ctx.translate(x, y); ctx.rotate(rot); if (shadow) shade(ctx, true, 14, 8, .28); ctx.drawImage(im, -w / 2, -h / 2, w, h); ctx.restore(); }

function emptyPage() { const p = newPage(); return p; } // the bare desk to the left of a closed book
function coverFront(n) { // cardboard cover, ransom-note title, torn note: the same kit as the home page
  const p = newPage(), { ctx } = p;
  ctx.fillStyle = "#c49a6c"; ctx.fillRect(0, 0, PW, PH);
  for (let i = 0; i < 2600; i++) { ctx.fillStyle = `rgba(${i % 2 ? "80,50,25" : "255,235,200"},${(.025 + (i % 7) * .006).toFixed(3)})`; ctx.fillRect((i * 7919) % PW, (i * 104729) % PH, 2 + (i % 5), 1 + (i % 3)); }
  ctx.fillStyle = "rgba(60,35,15,.06)"; for (let x = 0; x < PW; x += 9) ctx.fillRect(x, 0, 2, PH);
  const e = ctx.createLinearGradient(0, 0, 140, 0); e.addColorStop(0, "rgba(41,28,18,.35)"); e.addColorStop(1, "rgba(41,28,18,0)"); ctx.fillStyle = e; ctx.fillRect(0, 0, 140, PH);
  ctx.strokeStyle = "rgba(60,35,15,.35)"; ctx.lineWidth = 6; ctx.strokeRect(34, 34, PW - 68, PH - 68);
  drawIm(ctx, A.beige, 500, 370, 760, -.03); // torn paper behind the title
  let y = ransom(ctx, "Side", 190, 200, 700, 150, 5); ransom(ctx, "quests", 120, y - 10, 780, 150, 11);
  text(ctx, "SHAIBA IMANE", 500, 840, `26px ${F_TYPE}`, "rgba(43,36,32,.8)", "center", 6);
  text(ctx, `${t("quests.kicker")}${n}${t("quests.kickerAfter")}`.toUpperCase(), 500, 880, `22px ${F_TYPE}`, "rgba(43,36,32,.7)", "center", 4);
  drawIm(ctx, A.lined, 330, 1040, 400, -.05); text(ctx, t("quests.open"), 330, 1075, `70px ${F_HAND}`, INK, "center");
  drawIm(ctx, A.sun, 790, 1010, 190, .1); drawIm(ctx, A.straw, 820, 1190, 120, -.2); drawIm(ctx, A.flower, 170, 1230, 110, .3); drawIm(ctx, A.sparkles, 880, 800, 110, .2);
  drawIm(ctx, A.tape, 120, 90, 150, -.7); drawIm(ctx, A.tape, 880, 1240, 150, -.75);
  return p;
}
function coverLeft(n, pageNo) { // inside of the cover: the title page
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
  const legend = mkPaper(A.lined, 430, (x, w, h) => ["done", "in-progress", "next"].forEach((st, i) => { const yy = h * (.44 + i * .17); statusIcon(x, 70, yy - 9, 15, st); text(x, STATUS_LABEL[st], 105, yy, `26px ${F_TYPE}`); }));
  place(p, item(legend, 290, 1090, -0.03), item(mkImg(A.sun, 160), 830, 340, .15), item(mkImg(A.sparkles, 100), 890, 240, -.2), item(mkImg(A.pin, 50), 120, 1010, .3));
  return p;
}
function contentsRight(quests, goTo, pageNo) {
  const p = newPage(), { ctx } = p; paper(ctx, "R");
  header(ctx, t("quests.contents").toUpperCase(), "NO. 00");
  ransom(ctx, t("quests.contents"), 120, 175, 760, 105, 9);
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
  place(p, item(mkImg(A.straw, 120), 830, 1120, .2), item(mkImg(A.gingham, 100), 190, 1170, -.15), item(mkImg(A.plant, 130), 560, 1240, .05));
  return p;
}
function questLeft(q, im, idx, pageNo) {
  const p = newPage(), { ctx } = p; paper(ctx, "L");
  const st = STATUS_LABEL[q.statut] ? q.statut : "in-progress";
  header(ctx, `SIDE QUEST · ${NO(q, idx)}`, q.titre.toUpperCase().slice(0, 26));
  text(ctx, STATUS_LABEL[st], 740, 1010, `46px ${F_HAND}`, INK, "center"); noteArrow(ctx, 760, 1030, 790, 940, 50);
  pageNumber(ctx, pageNo, "L");
  const tools = q.outils || [];
  const toolsNote = mkPaper(A.kraft, 440, (x, w, h) => { text(x, "Tools:", w * .16, h * .3, `46px ${F_HAND}`, INK); tools.forEach((tool, i) => text(x, tool, w * .16 + (i % 2) * w * .36, h * .43 + Math.floor(i / 2) * 44, `28px ${F_HAND.replace('"i eat crayons", ', '"i eat crayons", ')}`, INK)); });
  const cx = 500, cy = 560, pw = 800, ph = 640;
  place(p, item(mkImg([A.scrapCream, A.scrapPink, A.scrapGreen][idx % 3], 880), cx + 40, cy + 30, 0.05),
    item(mkPrint(im, pw, ph), cx, cy + 22, -0.022),
    item(mkTape(190), cx - 40, cy - 330, 0.1),
    item(toolsNote, 280, 1100, -0.03),
    item(mkImg(A.straw, 120), 790, 890, .2), item(mkImg(A.sparkles, 110), 880, 720, .2), item(mkImg(A.flower, 120), 120, 900, -.2));
  return p;
}
function questRight(q, idx, pageNo) { // clean text page (reference 3): collage on top, then a plain title, an intro line and a bulleted list
  const p = newPage(), { ctx } = p; paper(ctx, "R");
  const st = STATUS_LABEL[q.statut] ? q.statut : "in-progress", live = q.lien && st !== "next", full = q.slug ? `quest.html?q=${encodeURIComponent(q.slug)}` : null;
  text(ctx, `NO. ${NO(q, idx)}`, PW - 110, 130, `24px ${F_TYPE}`, INK, "right", 2);
  const INK2 = "#2b1a17", SANS = '"Helvetica Neue", Helvetica, Arial, sans-serif';
  let y = 660; ctx.font = `500 88px ${SANS}`;
  const title = `${q.titre.toUpperCase()}:`; let size = 88; while (ctx.measureText(title).width > 780 && size > 46) { size -= 4; ctx.font = `500 ${size}px ${SANS}`; }
  text(ctx, title, 110, y, `500 ${size}px ${SANS}`, INK2); y += 62;
  ctx.font = `30px ${F_TYPE}`; for (const line of wrap(ctx, q.description, 760).slice(0, 5)) { text(ctx, line, 110, y, `30px ${F_TYPE}`, INK2); y += 46; }
  y += 22;
  const bullets = [`${STATUS_LABEL[st]}`, ...(q.outils || []).slice(0, 6).map((tool) => tool)];
  for (const b of bullets) { text(ctx, "•", 118, y, `30px ${F_TYPE}`, INK2); text(ctx, b, 160, y, `30px ${F_TYPE}`, INK2); y += 44; }
  if (live && full) { ctx.font = `28px ${F_TYPE}`; const lab = t("quests.full"), lw = ctx.measureText(lab).width; text(ctx, lab, 110, 1250, `28px ${F_TYPE}`); ctx.fillStyle = INK; ctx.fillRect(110, 1258, lw, 3); p.regions.push({ x: 90, y: 1215, w: lw + 40, h: 60, href: full }); }
  pageNumber(ctx, pageNo, "R");
  if (live || full) { // the beige "click here" note of the home page: tap it, or drag it away
    const label = live ? t("quests.view") : t("quests.full");
    const note = mkPaper(A.beige, 400, (x, w, h) => { x.font = `54px ${F_HAND}`; wrap(x, label, w - 110).forEach((l, i, arr) => text(x, l, w / 2, h * .56 - (arr.length - 1) * 30 + i * 60, `54px ${F_HAND}`, INK, "center")); });
    place(p, item(note, 430, 340, -0.04, live ? { ext: q.lien } : { href: full }));
  }
  place(p, item(mkImg(A.sun, 150), 800, 300, .15), item(mkImg(A.sparkles, 100), 880, 190, -.2), item(mkImg(A.gingham, 100), 770, 520, .2), item(mkImg(A.pin, 46), 200, 190, .2));
  return p;
}
function blankPage() { const p = newPage(); paper(p.ctx, "R"); compose(p); return p; }

// ---------------------------------------------------------------- WebGL: the notebook and the turning sheet
const H = PH / PW, M = 1.16, N = 40; // page height / width, margin around the book in the canvas, strips in the sheet
let gl = null, progs = {}, quad = null, sheetBuf = null, sheetData = null, blankTex = null;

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
      c.rgb *= 1.0 - uAmt * m * 0.5; o = vec4(c.rgb * c.a, c.a); }`);
  progs.sheet = compile(head + `in vec2 aXZ; in float aY; in float aS; in float aPsi; uniform vec2 uScale, uPivot; uniform float uH; out float vS; out float vV; out float vPsi;
    void main(){ float pf = 1.0 / (1.0 - 0.22 * aXZ.y); vec2 p = (vec2(aXZ.x, aY) - vec2(uPivot.x, 0.0)) * pf; gl_Position = vec4(p * uScale, 0.0, 1.0); vS = aS; vV = 0.5 - aY / uH; vPsi = aPsi; }`,
  head + `uniform sampler2D uFront, uBack; in float vS; in float vV; in float vPsi; out vec4 o;
    void main(){ bool front = cos(vPsi) > 0.0; vec4 cf = texture(uFront, vec2(vS, vV)); vec4 cb = texture(uBack, vec2(1.0 - vS, vV));
      vec4 c = front ? cf : cb; vec2 n = vec2(-sin(vPsi), cos(vPsi)); if (!front) n = -n;
      float l = dot(n, normalize(vec2(-0.45, 0.9))); float shade = 0.8 + 0.24 * l; shade *= mix(0.9, 1.0, smoothstep(0.0, 0.1, vS));
      float spec = pow(max(l, 0.0), 14.0) * 0.07; o = vec4(c.rgb * shade + spec, 1.0); }`);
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
let pagesAll = [], texAll = []; // [bare desk, cover, title page, contents, quest pages…]; `pages`/`textures` are the view for the current mode (phones skip the desk page)
const applyView = () => { pages = single ? pagesAll.slice(1) : pagesAll; textures = single ? texAll.slice(1) : texAll; };
const dirtyPages = new Set();
let single = false, pos = 0, dirty = true, scheduled = false, anim = null, drag = null, wheelTimer = 0, interacted = false;
const nPos = () => single ? pages.length : pages.length / 2;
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
}
function visiblePages() { const s = Math.round(pos); return single ? [{ pg: pages[s], j: s, side: "R" }] : [{ pg: pages[2 * s], j: 2 * s, side: "L" }, { pg: pages[2 * s + 1], j: 2 * s + 1, side: "R" }]; }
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
  if (anim) schedule();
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
const goToPage = (jAll) => goPos(single ? Math.max(0, jAll - 1) : Math.floor(jAll / 2)); // jAll: index in the full page list

function updateUI() {
  const n = nPos(), cur = Math.round(pos), open = single ? 1 : Math.max(0, Math.min(1, pos));
  counter.textContent = `${String(cur).padStart(2, "0")} / ${String(n - 1).padStart(2, "0")}`;
  root.style.setProperty("--open", open.toFixed(3)); root.classList.toggle("is-closed", pos < 0.5);
  btnClose.setAttribute("aria-label", pos < 0.5 ? t("quests.openBook") : t("quests.closeBook")); btnClose.querySelector("span").textContent = pos < 0.5 ? "▭" : "✕";
  tabsEl.querySelectorAll(".cn__tab").forEach((b, i) => b.classList.toggle("is-active", !single && cur === i + 2));
  btnPrev.disabled = pos <= 0.001; btnNext.disabled = pos >= n - 1 - 0.001;
}

// ---------------------------------------------------------------- layout
function layout() {
  const vw = innerWidth, vh = innerHeight, wasSingle = single, curAll = single ? Math.round(pos) + 1 : 2 * Math.round(pos) + 1;
  single = vw < 760 || vw / vh < 0.95;
  const a = single ? 0.75 : 1.5, availH = Math.max(260, vh - (vw < 640 ? 250 : 262));
  const bh = Math.min(availH, (vw * (single ? 0.9 : 0.95)) / a), bw = bh * a;
  root.classList.toggle("is-single", single);
  root.style.setProperty("--bw", `${bw}px`); root.style.setProperty("--bh", `${bh}px`);
  root.style.setProperty("--cw", `${bw * M}px`); root.style.setProperty("--ch", `${bh * M}px`);
  root.style.setProperty("--sx", "0px");
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(bw * M * dpr); canvas.height = Math.round(bh * M * dpr);
  if (pagesAll.length) { applyView(); if (wasSingle !== single) pos = single ? Math.max(0, curAll - 1) : Math.floor(curAll / 2); }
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
  if (!drag) {
    const hit = pageAt(e.clientX, e.clientY), it = hit && atRest() ? itemAtPoint(hit) : null;
    canvas.classList.toggle("is-item", !!it); canvas.classList.toggle("is-link", !!(it?.action || regionAt(hit) || (pos < 0.001 && hit && hit.px >= 0.5)));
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
btnClose.addEventListener("click", () => goPos(pos < 0.5 ? 1 : 0));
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
    const L = loadImage, h = (n) => L(`assets/img/home/${n}.webp`), qd = (n) => L(`assets/img/quests/${n}.webp`);
    const [tape, scrapCream, scrapPink, scrapGreen, beige, lined, kraft, straw, flower, gingham, sun, sparkles, plant, pin] = await Promise.all([h("tape-kraft"), qd("scrap-cream"), qd("scrap-pink"), qd("scrap-green"), h("paper-note-click-here"), h("paper-lined-skills"), h("paper-kraft-intro"), h("button-strawberry-gingham"), h("button-flower-frosted"), h("button-gingham-blue"), h("sticker-sun"), h("sticker-sparkles"), h("sticker-plant-flowers"), h("pushpin-wood")]);
    A = { tape, scrapCream, scrapPink, scrapGreen, beige, lined, kraft, straw, flower, gingham, sun, sparkles, plant, pin };
    const imgs = await Promise.all(quests.map((q) => q.apercu?.url && q.statut !== "next" ? loadImage(q.apercu.ext === "gif" ? q.apercu.url : imageUrl(q.apercu, { width: 900, height: 720 })) : null));
    const n = quests.length, built = [emptyPage(), coverFront(n), coverLeft(n, 1), contentsRight(quests, (i) => 4 + 2 * i, 2)];
    quests.forEach((q, i) => { built.push(questLeft(q, imgs[i], i, 3 + 2 * i), questRight(q, i, 4 + 2 * i)); });
    built.forEach(compose); pagesAll = built; texAll = built.map((p) => makeTexture(p.c)); applyView();
    blankTex = makeTexture(blankPage().c);
    tabsEl.replaceChildren(...quests.map((q, i) => { const b = document.createElement("button"); b.type = "button"; b.className = "cn__tab"; b.textContent = NO(q, i); b.style.setProperty("--tab", TAB_COLORS[i % TAB_COLORS.length]); b.setAttribute("aria-label", q.titre); b.addEventListener("click", () => goPos(2 + i)); return b; }));
    status.textContent = ""; layout(); updateUI(); root.classList.add("is-ready");
  } catch (err) {
    console.error("[quests] failed:", err);
    showMessage(t("quests.errorTitle"), t("works.checkConnection"), true); status.textContent = t("quests.error");
  }
}
initSoundToggle();
layout();
load();
