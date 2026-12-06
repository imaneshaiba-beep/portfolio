// Quests — infinite fisheye wall. Experiments come from Sanity (`quest` documents) and are
// scattered as photos on a canvas that wraps on both axes. Drag / wheel / arrow keys move it;
// a lens at the centre of the screen magnifies the tiles under it and shrinks the ones at the edges.
import { t } from "./i18n.js"; // first: translates the page before anything else runs
import { sanityQuery, imageUrl } from "./sanity.js";
import { addMarkers } from "./marker.js";
import { play, initSoundToggle } from "./sound.js";
import "./glass.js";

const QUERY = `*[_type == "quest"] | order(ordre asc) {
  _id, titre, statut, description, outils, lien, "slug": slug.current,
  "apercu": apercu { alt, hotspot, "url": asset->url, "ext": asset->extension, "lqip": asset->metadata.lqip }
}`;
const STATUS_LABEL = { done: t("status.done"), "in-progress": t("status.in-progress"), next: t("status.next") };

const LENS = 0.24;          // strength of the bend (0 = flat grid)
const INERTIA = 0.94;       // momentum kept after releasing a drag (per 1/60 s)
const WHEEL = 0.42;         // wheel / trackpad sensitivity
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const lab = document.querySelector("[data-lab]");
const stage = document.querySelector("[data-stage]");
const world = document.querySelector("[data-world]");
const indexList = document.querySelector("[data-index]");
const status = document.querySelector("[data-status]");
const hint = document.querySelector("[data-hint]");
const message = document.querySelector("[data-message]");
const heroTpl = document.getElementById("hero-template");

let quests = [];
let els = [];                 // { el, item, i, j } — one per visible copy of an item
let items = [];               // one per thing on the wall, in period coordinates
let P = { w: 1, h: 1 };       // size of one period of the wall
let vw = 0, vh = 0, m = 0, k = LENS * 3.3;
let ox = 0, oy = 0, vx = 0, vy = 0;
let running = false, last = 0, hero = { x: 0, y: 0 };

// ---------- helpers ----------
const mod = (a, n) => ((a % n) + n) % n;
const smooth = (a, b, x) => { const u = Math.min(1, Math.max(0, (x - a) / (b - a))); return u * u * (3 - 2 * u); };
function rng(seed) { // small seeded random: the wall looks the same on every visit
  return () => { seed = (seed + 0x6D2B79F5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
}

// ---------- content ----------
function tileEl(q, index) {
  const st = STATUS_LABEL[q.statut] ? q.statut : "in-progress";
  const el = document.createElement("div");
  el.className = "tile" + (st === "next" ? " tile--next" : "");
  const photo = document.createElement("div"); photo.className = "tile__photo";
  if (q.apercu?.url && st !== "next") {
    const img = document.createElement("img");
    img.src = q.apercu.ext === "gif" ? q.apercu.url : imageUrl(q.apercu, { width: 480, height: 384 });
    img.alt = ""; img.decoding = "async"; img.width = 480; img.height = 384;
    photo.append(img);
    if (q.apercu.lqip) photo.style.setProperty("--lqip", `url("${q.apercu.lqip}")`);
  } else photo.textContent = "?";
  const n = document.createElement("span"); n.className = "tile__n"; n.textContent = `[${String(index + 1).padStart(2, "0")}]`;
  const cap = document.createElement("p"); cap.className = "tile__cap";
  const icon = document.createElement("span"); icon.className = `status-icon status-icon--${st}`;
  const title = document.createElement("span"); title.textContent = q.titre;
  cap.append(icon, title);
  el.append(photo, n, cap);
  if (q.slug) el.dataset.open = `quest.html?q=${encodeURIComponent(q.slug)}`;
  return el;
}

// ---------- layout: scatter the tiles on a grid of cells, one jittered tile per cell ----------
function build() {
  vw = stage.clientWidth; vh = stage.clientHeight;
  const small = vw < 640;
  const cw = small ? Math.max(150, vw * 0.4) : Math.min(340, Math.max(210, vw * 0.19)), ch = cw * 0.86;
  const tw = cw * 0.62, th = tw * 0.8;
  k = (small ? 0.5 : LENS * 3.3);
  m = cw;
  world.style.setProperty("--cw", `${cw}px`);
  world.style.setProperty("--tw", `${tw}px`); world.style.setProperty("--th", `${th}px`);
  world.style.setProperty("--hw", `${cw * 1.9}px`); world.style.setProperty("--hh", `${ch * 1.9}px`);

  const words = t("quests.words").split("|");
  const need = Math.max(quests.length, 8) + words.length + 4; // + the 2×2 cells of the title
  const R = Math.max(4, Math.ceil(Math.sqrt(need / 1.4))), C = Math.max(4, Math.ceil(need / R));
  const c0 = Math.floor(C / 2) - 1, r0 = Math.floor(R / 2) - 1;
  const rand = rng(7);
  const free = [];
  for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) if (!(c >= c0 && c <= c0 + 1 && r >= r0 && r <= r0 + 1)) free.push([c, r]);
  for (let i = free.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [free[i], free[j]] = [free[j], free[i]]; }
  const tileCount = free.length - words.length;
  const kinds = [...Array.from({ length: tileCount }, (_, i) => ({ type: "tile", q: i % quests.length })), ...words.map((w) => ({ type: "word", w }))];
  for (let i = kinds.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [kinds[i], kinds[j]] = [kinds[j], kinds[i]]; }

  P = { w: C * cw, h: R * ch };
  hero = { x: (c0 + 1) * cw, y: (r0 + 1) * ch };
  items = [{ type: "hero", x: hero.x, y: hero.y }];
  kinds.forEach((kind, i) => {
    const [c, r] = free[i];
    const jx = (rand() - 0.5) * (cw - tw) * 0.8, jy = (rand() - 0.5) * (ch - th) * 0.8;
    items.push({ ...kind, x: (c + 0.5) * cw + jx, y: (r + 0.5) * ch + jy, rot: (rand() - 0.5) * 5 });
  });

  // one DOM node per visible copy of each item (the wall repeats every period)
  const nx = Math.ceil((vw + 2 * m) / P.w), ny = Math.ceil((vh + 2 * m) / P.h);
  els = [];
  const frag = document.createDocumentFragment();
  for (const item of items) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    let el;
    if (item.type === "hero") { el = heroTpl.content.firstElementChild.cloneNode(true); el.querySelector("[data-count]").textContent = quests.length; }
    else if (item.type === "word") { el = document.createElement("span"); el.className = "word"; el.textContent = item.w; }
    else { el = tileEl(quests[item.q], item.q); el.querySelector(".tile__photo").style.setProperty("--rot", `${item.rot.toFixed(2)}deg`); }
    frag.append(el);
    els.push({ el, item, i, j });
  }
  world.replaceChildren(frag);
  addMarkers(world);
}

// ---------- fisheye render ----------
function render() {
  const cx = vw / 2, cy = vh / 2, D = 1.25;
  for (const e of els) {
    const { item } = e;
    const x = mod(item.x + ox + m, P.w) - m + e.i * P.w;
    const y = mod(item.y + oy + m, P.h) - m + e.j * P.h;
    const nxv = (x - cx) / cx, nyv = (y - cy) / cy;
    const d = Math.hypot(nxv, nyv) / D;
    const f = (k + 1) / (k * d + 1);                 // radial push: the centre spreads apart, the edges stay put
    const s = Math.pow((k + 1) / ((k * d + 1) ** 2), 0.6); // local scale of the lens
    const g = 1 + (f - 1) * 0.4;                      // softer push so the middle stays dense
    const px = cx + nxv * g * cx, py = cy + nyv * g * cy;
    const off = px < -m * 1.5 || px > vw + m * 1.5 || py < -m * 1.5 || py > vh + m * 1.5;
    if (off !== e.off) { e.off = off; e.el.style.visibility = off ? "hidden" : ""; }
    if (off) continue;
    e.el.style.transform = `translate(${px.toFixed(1)}px,${py.toFixed(1)}px) translate(-50%,-50%) scale(${s.toFixed(3)})`;
    if (item.type === "tile") { e.el.style.zIndex = Math.round(s * 100); e.el.style.setProperty("--cap", smooth(1.18, 1.4, s).toFixed(2)); }
  }
}

function frame(now) {
  const dt = Math.min(48, now - last) / 16.667; last = now;
  if (!drag) {
    ox += vx * dt; oy += vy * dt;
    const decay = Math.pow(INERTIA, dt);
    vx *= decay; vy *= decay;
  }
  render();
  if (drag || Math.abs(vx) > 0.04 || Math.abs(vy) > 0.04) requestAnimationFrame(frame);
  else running = false;
}
function wake() { if (!running) { running = true; last = performance.now(); requestAnimationFrame(frame); } }
function touched() { hint.classList.add("is-gone"); }

// ---------- input ----------
let drag = null;
stage.addEventListener("pointerdown", (e) => {
  if (e.button > 0) return;
  drag = { id: e.pointerId, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: false, target: e.target, t: e.timeStamp };
  vx = vy = 0;
  stage.setPointerCapture(e.pointerId);
  wake();
});
stage.addEventListener("pointermove", (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 6) { drag.moved = true; stage.classList.add("is-dragging"); touched(); }
  ox += dx; oy += dy;
  const dt = Math.max(1, e.timeStamp - drag.t) / 16.667;
  vx = vx * 0.6 + (dx / dt) * 0.4; vy = vy * 0.6 + (dy / dt) * 0.4; // smoothed release velocity
  drag.x = e.clientX; drag.y = e.clientY; drag.t = e.timeStamp;
});
function release(e) {
  if (!drag || e.pointerId !== drag.id) return;
  const d = drag; drag = null;
  stage.classList.remove("is-dragging");
  if (reduceMotion || e.type === "pointercancel") vx = vy = 0;
  if (!d.moved) { // a tap: open the quest under the finger
    vx = vy = 0;
    const tile = d.target.closest?.(".tile[data-open]");
    if (tile) { play("paper"); location.href = tile.dataset.open; }
  }
  wake();
}
stage.addEventListener("pointerup", release);
stage.addEventListener("pointercancel", release);
stage.addEventListener("dragstart", (e) => e.preventDefault());
stage.addEventListener("wheel", (e) => {
  e.preventDefault(); touched();
  ox -= e.deltaX * WHEEL; oy -= e.deltaY * WHEEL; // the wall follows the gesture, like a map
  wake();
}, { passive: false });
stage.addEventListener("keydown", (e) => {
  const dir = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
  if (!dir) return;
  e.preventDefault(); touched();
  if (reduceMotion) { ox += dir[0] * 120; oy += dir[1] * 120; } else { vx += dir[0] * 14; vy += dir[1] * 14; }
  wake();
});
// soft paper sound when the pointer moves onto another photo
stage.addEventListener("mouseover", (e) => {
  if (window.matchMedia("(hover: none)").matches || drag) return;
  const c = e.target.closest?.(".tile");
  if (c && !c.contains(e.relatedTarget)) play("paper");
});

// ---------- loading ----------
function showMessage(title, text, retry) {
  message.replaceChildren();
  const a = document.createElement("p"); a.textContent = title;
  const b = document.createElement("p"); b.textContent = text;
  message.append(a, b);
  if (retry) {
    const btn = document.createElement("button");
    btn.type = "button"; btn.className = "works__retry"; btn.textContent = t("works.retry");
    btn.addEventListener("click", load, { once: true });
    message.append(btn);
  }
  message.hidden = false;
  hint.classList.add("is-gone");
}

async function load() {
  status.textContent = t("quests.loading");
  message.hidden = true;
  try {
    quests = await sanityQuery(QUERY);
    // Preview only: quests.html?demo=6 shows placeholder tiles to see the wall layout.
    const demo = parseInt(new URLSearchParams(location.search).get("demo"), 10);
    if (!quests.length && demo > 0) {
      const st = ["done", "in-progress", "next"];
      quests = Array.from({ length: demo }, (_, i) => ({ _id: `demo-${i}`, slug: `demo-${i}`, titre: `Experiment ${i + 1}`, statut: st[i % 3], description: "Placeholder", outils: [] }));
    }
    if (!quests.length) {
      showMessage(t("quests.emptyTitle"), t("quests.emptyText"));
      status.textContent = t("quests.empty");
      return;
    }
    // list for keyboard and screen-reader users (the wall itself is decorative for them)
    indexList.replaceChildren(...quests.map((q) => {
      const li = document.createElement("li"), a = document.createElement(q.slug ? "a" : "span");
      if (q.slug) a.href = `quest.html?q=${encodeURIComponent(q.slug)}`;
      a.textContent = `${q.titre} — ${STATUS_LABEL[q.statut] || STATUS_LABEL["in-progress"]}`;
      li.append(a); return li;
    }));
    status.textContent = "";
    await document.fonts.ready;
    build();
    ox = vw / 2 - hero.x; oy = vh / 2 - hero.y; // start with the title under the lens
    render();
    lab.classList.add("is-ready");
  } catch (err) {
    console.error("[quests] Sanity fetch failed:", err);
    showMessage(t("quests.errorTitle"), t("works.checkConnection"), true);
    status.textContent = t("quests.error");
  }
}

let resizeTimer;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { if (quests.length) { build(); render(); } }, 150);
});

addMarkers();
initSoundToggle();
load();
