// Quests — DA 4 "coverflow". The quests are paper prints in a fan: the one in the middle is flat, its
// neighbours are turned away in perspective. Drag, scroll, click a neighbour, press ← → or use the dots.
// Content comes from Sanity (`quest` documents); the text under the fan is real HTML.
import { t } from "./i18n.js"; // first: translates the page before anything else runs
import { sanityQuery, imageUrl } from "./sanity.js";
import { addMarkers } from "./marker.js";
import { play, initSoundToggle } from "./sound.js";
import "./glass.js";

const QUERY = `*[_type == "quest"] | order(ordre asc) {
  _id, titre, ordre, statut, description, outils, lien, "slug": slug.current,
  "apercu": apercu { alt, hotspot, "url": asset->url, "ext": asset->extension, "lqip": asset->metadata.lqip }
}`;
const STATUS_LABEL = { done: t("status.done"), "in-progress": t("status.in-progress"), next: t("status.next") };
const ANGLE = 58;                       // how far the neighbours turn away (degrees)
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const root = document.querySelector("[data-cf]");
const stage = document.querySelector("[data-stage]");
const track = document.querySelector("[data-track]");
const filterEl = document.querySelector("[data-filter]");
const ticksEl = document.querySelector("[data-ticks]");
const info = document.querySelector("[data-info]");
const status = document.querySelector("[data-status]");
const message = document.querySelector("[data-message]");
const $ = (n) => info.querySelector(`[data-${n}]`);

let all = [], list = [], filterKey = "all";
let pos = 0, target = 0, vel = 0, drag = null, running = false, last = 0, active = -1, idleTimer = 0;
let cw = 360, near = 280, far = 120;
const nodes = new Map();
const mod = (a, n) => ((a % n) + n) % n;
const wraps = () => list.length >= 3;                    // fewer than three quests: no looping, no duplicates
const qAt = (k) => list[wraps() ? mod(k, list.length) : k];
const clampK = (k) => wraps() ? k : Math.max(0, Math.min(list.length - 1, k));

// ---------------------------------------------------------------- cards
function createCard(k) {
  const q = qAt(k), st = STATUS_LABEL[q.statut] ? q.statut : "in-progress";
  const li = document.createElement("li"); li.className = "cf__card"; li.dataset.k = k;
  const paper = document.createElement("div"); paper.className = "cf__paper";
  if (q.apercu?.url && st !== "next") {
    const img = document.createElement("img"); img.className = "cf__img"; img.alt = ""; img.decoding = "async"; img.width = 720; img.height = 576;
    img.src = q.apercu.ext === "gif" ? q.apercu.url : imageUrl(q.apercu, { width: 720, height: 576 });
    if (q.apercu.lqip) img.style.background = `url("${q.apercu.lqip}") center / cover`;
    paper.append(img);
  } else { const soon = document.createElement("div"); soon.className = "cf__soon"; soon.textContent = t("quests.soon"); paper.append(soon); }
  const tape = document.createElement("img"); tape.className = "cf__tape"; tape.alt = ""; tape.src = "assets/img/home/tape-kraft.webp"; paper.append(tape);
  li.append(paper); track.append(li); nodes.set(k, li); return li;
}
function layout() {
  const w = stage.clientWidth, h = stage.clientHeight;
  cw = Math.max(150, Math.min(w * (w < 640 ? 0.6 : 0.27), h * 1.0));
  near = cw * 0.8; far = cw * 0.34;
  stage.style.setProperty("--cw", `${cw}px`);
}
function render() {
  const n = list.length; if (!n) return;
  let lo = Math.floor(pos) - 4, hi = Math.ceil(pos) + 4;
  if (!wraps()) { lo = Math.max(0, lo); hi = Math.min(n - 1, hi); }
  for (const [k, el] of nodes) if (k < lo || k > hi) { el.remove(); nodes.delete(k); }
  for (let k = lo; k <= hi; k++) {
    const el = nodes.get(k) || createCard(k), d = k - pos, ad = Math.abs(d), sg = d < 0 ? -1 : 1, m = Math.min(ad, 1);
    const x = sg * (m * near + Math.max(0, ad - 1) * far), z = -Math.min(ad, 3) * 60;
    const tilt = ((mod(k, 3)) - 1) * 1.3 * (1 - m * 0.5), sc = 1 - Math.min(ad, 3) * 0.075;
    el.style.transform = `translate(-50%, -50%) translateX(${x.toFixed(1)}px) translateZ(${z.toFixed(0)}px) rotateY(${(sg * m * ANGLE).toFixed(1)}deg) rotate(${tilt.toFixed(2)}deg) scale(${sc.toFixed(3)})`;
    el.style.zIndex = 100 - Math.round(ad * 10);
    el.style.opacity = ad > 3.4 ? 0 : ad > 2.4 ? (1 - (ad - 2.4)).toFixed(2) : 1;
    el.classList.toggle("is-front", ad < 0.5);
  }
  updateActive();
}

// ---------------------------------------------------------------- the text of the quest in front
function updateActive() {
  const n = list.length, idx = wraps() ? mod(Math.round(pos), n) : Math.max(0, Math.min(n - 1, Math.round(pos)));
  if (idx === active) return;
  const first = active < 0; active = idx;
  const q = list[idx], st = STATUS_LABEL[q.statut] ? q.statut : "in-progress";
  $("n").textContent = `[${String(q.ordre ?? idx + 1).padStart(2, "0")}]`;
  const title = $("title"); title.textContent = q.titre; if (q.slug) title.href = `quest.html?q=${encodeURIComponent(q.slug)}`; else title.removeAttribute("href");
  $("icon").className = `status-icon status-icon--${st}`; $("status-label").textContent = STATUS_LABEL[st];
  $("desc").textContent = q.description || ""; $("tools").textContent = (q.outils || []).join(" · ");
  const live = $("live"), full = $("full");
  if (q.lien && st !== "next") { live.href = q.lien; live.setAttribute("aria-label", t("quests.viewAria", { t: q.titre })); } else { live.removeAttribute("href"); live.removeAttribute("aria-label"); }
  if (q.slug) full.href = `quest.html?q=${encodeURIComponent(q.slug)}`; else full.removeAttribute("href");
  addMarkers(info);
  ticksEl.querySelectorAll(".cf__dot").forEach((b, i) => b.setAttribute("aria-current", i === idx ? "true" : "false"));
  if (!first) { info.classList.remove("is-swap"); void info.offsetWidth; info.classList.add("is-swap"); play("paper"); }
}

// ---------------------------------------------------------------- motion
function frame(now) {
  const dt = Math.min(64, now - last); last = now;
  if (!drag) {
    if (reduceMotion) pos = target;
    else pos += (target - pos) * (1 - Math.exp(-dt / 95));
    if (Math.abs(target - pos) < 0.0008) pos = target;
  }
  render();
  if (drag || pos !== target) requestAnimationFrame(frame); else running = false;
}
function wake() { if (!running) { running = true; last = performance.now(); requestAnimationFrame(frame); } }
function go(k) { target = clampK(k); wake(); }
const step = (d) => go(Math.round(target) + d);

stage.addEventListener("pointerdown", (e) => {
  if (e.button > 0 || !list.length) return;
  drag = { id: e.pointerId, x0: e.clientX, pos0: pos, moved: false, lastX: e.clientX, lastT: e.timeStamp, card: e.target.closest?.(".cf__card") };
  vel = 0; stage.setPointerCapture(e.pointerId); wake();
});
stage.addEventListener("pointermove", (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  const dx = e.clientX - drag.x0;
  if (!drag.moved && Math.abs(dx) > 6) { drag.moved = true; stage.classList.add("is-dragging"); }
  if (!drag.moved) return;
  const before = pos; pos = drag.pos0 - dx / near;
  if (!wraps()) pos = Math.max(0, Math.min(list.length - 1, pos));
  const dtm = Math.max(1, e.timeStamp - drag.lastT); vel = vel * 0.6 + ((pos - before) / dtm) * 0.4; drag.lastT = e.timeStamp;
});
function release(e) {
  if (!drag || e.pointerId !== drag.id) return;
  const d = drag; drag = null; stage.classList.remove("is-dragging");
  if (!d.moved && e.type === "pointerup") { // a tap: bring a neighbour to the front, or open the quest in front
    const k = d.card ? Number(d.card.dataset.k) : null;
    if (k != null && k !== Math.round(target)) { go(k); return; }
    if (k != null) { const q = qAt(k); if (q?.slug) location.href = `quest.html?q=${encodeURIComponent(q.slug)}`; }
    target = pos; wake(); return;
  }
  target = clampK(Math.round(pos + vel * 170)); wake();
}
stage.addEventListener("pointerup", release); stage.addEventListener("pointercancel", release);
stage.addEventListener("wheel", (e) => {
  e.preventDefault(); const d = (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) / 360;
  pos = wraps() ? pos + d : Math.max(0, Math.min(list.length - 1, pos + d)); target = pos; wake();
  clearTimeout(idleTimer); idleTimer = setTimeout(() => go(Math.round(pos)), 130);
}, { passive: false });
document.addEventListener("keydown", (e) => {
  if (e.altKey || e.ctrlKey || e.metaKey || !list.length) return;
  if (e.key === "ArrowRight") { e.preventDefault(); step(1); } else if (e.key === "ArrowLeft") { e.preventDefault(); step(-1); }
});
document.querySelector("[data-next]").addEventListener("click", () => step(1));
document.querySelector("[data-prev]").addEventListener("click", () => step(-1));
let resizeTimer; window.addEventListener("resize", () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { layout(); render(); }, 100); });

// ---------------------------------------------------------------- filter + dots
function setFilter(key) {
  filterKey = key; list = key === "all" ? all : all.filter((q) => (STATUS_LABEL[q.statut] ? q.statut : "in-progress") === key);
  filterEl.querySelectorAll(".cf__chip").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.key === key)));
  for (const el of nodes.values()) el.remove(); nodes.clear();
  pos = target = 0; active = -1; vel = 0;
  ticksEl.replaceChildren(...list.map((q, i) => {
    const b = document.createElement("button"); b.type = "button"; b.className = "cf__dot"; b.setAttribute("aria-label", `${q.titre} (${t("quests.nth", { n: i + 1, total: list.length })})`);
    b.addEventListener("click", () => { const cur = Math.round(target); let dlt = i - mod(cur, list.length); if (wraps() && dlt > list.length / 2) dlt -= list.length; if (wraps() && dlt < -list.length / 2) dlt += list.length; go(wraps() ? cur + dlt : i); });
    return b;
  }));
  layout(); render();
}
function buildFilter() {
  const counts = { all: all.length }; for (const q of all) { const st = STATUS_LABEL[q.statut] ? q.statut : "in-progress"; counts[st] = (counts[st] || 0) + 1; }
  const keys = ["all", "done", "in-progress", "next"].filter((k) => counts[k]);
  filterEl.hidden = keys.length < 3; // nothing to filter with a single status
  filterEl.replaceChildren(...keys.map((k) => {
    const b = document.createElement("button"); b.type = "button"; b.className = "cf__chip"; b.dataset.key = k; b.setAttribute("aria-pressed", "false");
    b.append(k === "all" ? t("quests.all") : STATUS_LABEL[k]); const c = document.createElement("small"); c.textContent = counts[k]; b.append(c);
    b.addEventListener("click", () => setFilter(k)); return b;
  }));
}

// ---------------------------------------------------------------- loading
function showMessage(title, text, retry) {
  message.replaceChildren(); const a = document.createElement("p"); a.textContent = title; const b = document.createElement("p"); b.textContent = text; message.append(a, b);
  if (retry) { const btn = document.createElement("button"); btn.type = "button"; btn.className = "works__retry"; btn.textContent = t("works.retry"); btn.addEventListener("click", load, { once: true }); message.append(btn); }
  message.hidden = false;
}
async function load() {
  status.textContent = t("quests.loading"); message.hidden = true;
  try {
    all = await sanityQuery(QUERY);
    const demo = parseInt(new URLSearchParams(location.search).get("demo"), 10); // preview: quests.html?demo=6
    if (!all.length && demo > 0) { const st = ["done", "in-progress", "next"]; all = Array.from({ length: demo }, (_, i) => ({ _id: `d${i}`, slug: `demo-${i}`, titre: `Experiment ${i + 1}`, ordre: i + 1, statut: st[i % 3], description: "Placeholder — add your quests in Sanity.", outils: ["GSAP"] })); }
    if (!all.length) { showMessage(t("quests.emptyTitle"), t("quests.emptyText")); status.textContent = t("quests.empty"); info.hidden = true; return; }
    status.textContent = ""; buildFilter(); await document.fonts.ready; setFilter("all");
    root.classList.add("is-ready");
  } catch (err) {
    console.error("[quests] Sanity fetch failed:", err);
    showMessage(t("quests.errorTitle"), t("works.checkConnection"), true); status.textContent = t("quests.error");
  }
}
addMarkers(); initSoundToggle(); layout(); load();
