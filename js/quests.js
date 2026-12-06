// Quests — infinite collage. Each experiment (Sanity `quest` document) is a photo + a paper card;
// the collage repeats on both axes (drag, wheel, arrow keys). Selecting one opens its detail
// sheet on the side and brings it into the free part of the screen.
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
const PAPERS = ["var(--color-paper-cream)", "var(--color-folder-kraft)", "#f7e08f", "#f6c3d6"]; // card colours from the portfolio palette

const INERTIA = 0.94;       // momentum kept after releasing a drag (per 1/60 s)
const WHEEL = 0.8;          // wheel / trackpad sensitivity
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const lab = document.querySelector("[data-lab]");
const stage = document.querySelector("[data-stage]");
const world = document.querySelector("[data-world]");
const indexList = document.querySelector("[data-index]");
const status = document.querySelector("[data-status]");
const hint = document.querySelector("[data-hint]");
const message = document.querySelector("[data-message]");
const count = document.querySelector("[data-count]");
const fiche = document.querySelector("[data-fiche]");
const $ = (name) => fiche.querySelector(`[data-fiche-${name}]`);

let quests = [];
let els = [];                 // { el, item, i, j, sx, sy } — one per visible copy of a cluster
let P = { w: 1, h: 1 };       // size of one period of the collage
let vw = 0, vh = 0, m = 0;
let ox = 0, oy = 0, vx = 0, vy = 0;
let running = false, last = 0, tween = null, drag = null, current = -1, returnFocus = null;

const mod = (a, n) => ((a % n) + n) % n;

// ---------- one quest = one cluster ----------
function clusterEl(q, index) {
  const st = STATUS_LABEL[q.statut] ? q.statut : "in-progress";
  const el = document.createElement("div");
  el.className = "cluster" + (index % 2 ? " cluster--b" : "") + (st === "next" ? " cluster--next" : "");
  el.dataset.q = index;
  el.style.setProperty("--paper", PAPERS[index % PAPERS.length]);
  el.style.setProperty("--r1", `${(index % 3 - 1) * 1.4 + (index % 2 ? 1.5 : -1.5)}deg`);
  el.style.setProperty("--r2", `${(index % 2 ? -1 : 1) * (1.5 + (index % 3))}deg`);

  const photo = document.createElement("div"); photo.className = "cluster__photo";
  if (q.apercu?.url && st !== "next") {
    const img = document.createElement("img");
    img.src = q.apercu.ext === "gif" ? q.apercu.url : imageUrl(q.apercu, { width: 640, height: 512 });
    img.alt = ""; img.decoding = "async"; img.width = 640; img.height = 512;
    photo.append(img);
    if (q.apercu.lqip) photo.style.setProperty("--lqip", `url("${q.apercu.lqip}")`);
    const tape = document.createElement("img"); tape.className = "cluster__tape"; tape.alt = ""; tape.src = "assets/img/quests/tape-kraft-5-m.webp";
    tape.style.setProperty("--rt", `${index % 2 ? -8 : 7}deg`);
    photo.append(tape);
  } else photo.textContent = "?";

  const card = document.createElement("div"); card.className = "cluster__card";
  const mk = (tag, cls, text) => { const e = document.createElement(tag); e.className = cls; if (text != null) e.textContent = text; return e; };
  const line = mk("p", "cluster__line");
  line.append(mk("span", `status-icon status-icon--${st}`), mk("span", "cluster__desc", q.description || STATUS_LABEL[st]));
  card.append(mk("p", "cluster__n", `[${String(index + 1).padStart(2, "0")}]`), mk("h3", "cluster__title", q.titre), line);
  if (q.outils?.length) card.append(mk("p", "cluster__tools", q.outils.join(" · ")));
  el.append(photo, card);
  return el;
}

// ---------- layout: a grid of cells, one jittered cluster per cell, odd rows shifted ----------
function build() {
  vw = stage.clientWidth; vh = stage.clientHeight;
  const n = quests.length;
  const cw = Math.min(720, Math.max(380, vw * 0.5)), ch = cw * 0.8;
  m = cw * 0.6;
  world.style.setProperty("--cw", `${cw}px`); world.style.setProperty("--ch", `${ch}px`);
  const C = Math.max(3, Math.ceil(Math.sqrt(n * 1.6))), R = Math.max(2, Math.ceil(n / C));
  const stride = Math.max(1, Math.floor(n / 2));
  const cells = [];
  for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
    const jx = (((c * 7 + r * 3) % 5) / 4 - 0.5) * cw * 0.1, jy = (((c * 5 + r * 11) % 5) / 4 - 0.5) * ch * 0.1;
    cells.push({ q: (c + r * stride) % n, x: (c + 0.5 + (r % 2) * 0.5) * cw + jx, y: (r + 0.5) * ch * 1.04 + jy });
  }
  P = { w: C * cw, h: R * ch * 1.04 };
  const nx = Math.ceil((vw + 2 * m) / P.w) + 1, ny = Math.ceil((vh + 2 * m) / P.h) + 1;
  els = [];
  const frag = document.createDocumentFragment();
  for (const item of cells) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const el = clusterEl(quests[item.q], item.q);
    frag.append(el);
    els.push({ el, item, i, j, sx: 0, sy: 0 });
  }
  world.replaceChildren(frag);
  addMarkers(world);
  markActive();
}

function render() {
  for (const e of els) {
    const x = mod(e.item.x + ox + m, P.w) - m + e.i * P.w - P.w / 2 * 0; // copies lie side by side
    const y = mod(e.item.y + oy + m, P.h) - m + e.j * P.h;
    e.sx = x; e.sy = y;
    const off = x < -m * 1.4 || x > vw + m * 1.4 || y < -m * 1.4 || y > vh + m * 1.4;
    if (off !== e.off) { e.off = off; e.el.style.visibility = off ? "hidden" : ""; }
    if (!off) e.el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,-50%)`;
  }
}

function frame(now) {
  const dt = Math.min(48, now - last) / 16.667; last = now;
  if (tween) { // glide so the selected quest sits in the free part of the screen
    const k = 1 - Math.pow(0.82, dt);
    ox += (tween.x - ox) * k; oy += (tween.y - oy) * k;
    if (Math.abs(tween.x - ox) < 0.5 && Math.abs(tween.y - oy) < 0.5) tween = null;
  } else if (!drag) {
    ox += vx * dt; oy += vy * dt;
    const decay = Math.pow(INERTIA, dt); vx *= decay; vy *= decay;
  }
  render();
  if (drag || tween || Math.abs(vx) > 0.04 || Math.abs(vy) > 0.04) requestAnimationFrame(frame);
  else running = false;
}
function wake() { if (!running) { running = true; last = performance.now(); requestAnimationFrame(frame); } }
function touched() { hint.classList.add("is-gone"); }

// ---------- detail sheet ----------
function markActive() { for (const e of els) e.el.classList.toggle("is-active", Number(e.el.dataset.q) === current); }

function openFiche(index, from) {
  const q = quests[index]; if (!q) return;
  const st = STATUS_LABEL[q.statut] ? q.statut : "in-progress";
  if (!fiche.classList.contains("is-open")) returnFocus = document.activeElement;
  current = index;
  const photo = $("photo"); photo.replaceChildren();
  if (q.apercu?.url && st !== "next") {
    const img = document.createElement("img");
    img.src = q.apercu.ext === "gif" ? q.apercu.url : imageUrl(q.apercu, { width: 960, height: 768 });
    img.alt = q.apercu.alt || ""; img.width = 960; img.height = 768;
    photo.append(img);
  }
  $("n").textContent = `[${String(index + 1).padStart(2, "0")}]`;
  $("title").textContent = q.titre;
  $("icon").className = `status-icon status-icon--${st}`;
  $("status").textContent = STATUS_LABEL[st];
  $("text").textContent = q.description || "";
  $("tools").textContent = (q.outils || []).join(" · ");
  const live = $("live"), full = $("full");
  if (q.lien && st !== "next") { live.href = q.lien; live.setAttribute("aria-label", t("quests.viewAria", { t: q.titre })); } else { live.removeAttribute("href"); live.removeAttribute("aria-label"); }
  if (q.slug) full.href = `quest.html?q=${encodeURIComponent(q.slug)}`; else full.removeAttribute("href");
  fiche.inert = false; fiche.scrollTop = 0;
  fiche.classList.add("is-open");
  markActive();
  play("paper"); touched();
  // bring the cluster into the part of the screen the sheet leaves free
  const small = vw < 640;
  const freeW = small ? vw : vw - Math.min(480, vw * 0.92);
  const freeH = small ? vh * 0.22 * 2 : vh;
  const cx = freeW / 2, cy = small ? freeH / 2 : vh / 2 + 10;
  const target = from || els.filter((e) => e.item.q === index).sort((a, b) => Math.hypot(a.sx - cx, a.sy - cy) - Math.hypot(b.sx - cx, b.sy - cy))[0];
  if (target) { tween = { x: ox + cx - target.sx, y: oy + cy - target.sy }; if (reduceMotion) { ox = tween.x; oy = tween.y; tween = null; render(); } wake(); }
  $("title").parentElement.querySelector("[data-fiche-close]").focus({ preventScroll: true });
}

function closeFiche() {
  if (!fiche.classList.contains("is-open")) return;
  fiche.classList.remove("is-open"); fiche.inert = true; current = -1; markActive();
  (returnFocus && document.contains(returnFocus) ? returnFocus : stage).focus({ preventScroll: true });
}
fiche.querySelector("[data-fiche-close]").addEventListener("click", closeFiche);
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeFiche(); });

// ---------- input ----------
stage.addEventListener("pointerdown", (e) => {
  if (e.button > 0) return;
  drag = { id: e.pointerId, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: false, target: e.target, t: e.timeStamp };
  vx = vy = 0; tween = null;
  stage.setPointerCapture(e.pointerId);
  wake();
});
stage.addEventListener("pointermove", (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 6) { drag.moved = true; stage.classList.add("is-dragging"); touched(); }
  ox += dx; oy += dy;
  const dt = Math.max(1, e.timeStamp - drag.t) / 16.667;
  vx = vx * 0.6 + (dx / dt) * 0.4; vy = vy * 0.6 + (dy / dt) * 0.4;
  drag.x = e.clientX; drag.y = e.clientY; drag.t = e.timeStamp;
});
function release(e) {
  if (!drag || e.pointerId !== drag.id) return;
  const d = drag; drag = null;
  stage.classList.remove("is-dragging");
  if (reduceMotion || e.type === "pointercancel") vx = vy = 0;
  if (!d.moved) { // a tap: open the quest under the finger, or close the sheet on empty paper
    vx = vy = 0;
    const cl = d.target.closest?.(".cluster[data-q]");
    if (cl) openFiche(Number(cl.dataset.q), els.find((x) => x.el === cl));
    else closeFiche();
  }
  wake();
}
stage.addEventListener("pointerup", release);
stage.addEventListener("pointercancel", release);
stage.addEventListener("dragstart", (e) => e.preventDefault());
stage.addEventListener("wheel", (e) => {
  e.preventDefault(); touched(); tween = null;
  ox -= e.deltaX * WHEEL; oy -= e.deltaY * WHEEL;
  wake();
}, { passive: false });
stage.addEventListener("keydown", (e) => {
  const dir = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
  if (!dir) return;
  e.preventDefault(); touched(); tween = null;
  if (reduceMotion) { ox += dir[0] * 160; oy += dir[1] * 160; } else { vx += dir[0] * 16; vy += dir[1] * 16; }
  wake();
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
    // Preview only: quests.html?demo=6 shows placeholder quests to see the layout.
    const demo = parseInt(new URLSearchParams(location.search).get("demo"), 10);
    if (!quests.length && demo > 0) {
      const st = ["done", "in-progress", "next"];
      quests = Array.from({ length: demo }, (_, i) => ({ _id: `demo-${i}`, slug: `demo-${i}`, titre: `Experiment ${i + 1}`, statut: st[i % 3], description: "Placeholder", outils: [] }));
    }
    count.textContent = quests.length;
    if (!quests.length) {
      showMessage(t("quests.emptyTitle"), t("quests.emptyText"));
      status.textContent = t("quests.empty");
      return;
    }
    // keyboard / screen-reader entry: one button per quest opens its sheet
    indexList.replaceChildren(...quests.map((q, i) => {
      const li = document.createElement("li"), b = document.createElement("button");
      b.type = "button"; b.textContent = `${q.titre} — ${STATUS_LABEL[q.statut] || STATUS_LABEL["in-progress"]}`;
      b.addEventListener("click", () => openFiche(i));
      li.append(b); return li;
    }));
    status.textContent = "";
    await document.fonts.ready;
    build();
    ox = vw * 0.05; oy = vh * 0.08;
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
