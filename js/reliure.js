// Quests — DA 5 "reliure". An open ring binder you can drag through: left page of the first spread = intro,
// then for every quest a photo page (right) and a text page (left), and a last page. Content from Sanity (`quest`).
import { t } from "./i18n.js"; // first: translates the page before anything else runs
import { sanityQuery, imageUrl } from "./sanity.js";
import { play, initSoundToggle } from "./sound.js";
import "./glass.js";

const QUERY = `*[_type == "quest"] | order(ordre asc) {
  _id, titre, statut, description, outils, lien, "slug": slug.current,
  "apercu": apercu { alt, hotspot, "url": asset->url, "ext": asset->extension, "lqip": asset->metadata.lqip }
}`;
const STATUS_LABEL = { done: t("status.done"), "in-progress": t("status.in-progress"), next: t("status.next") };
const STICKERS = ["q-btn-strawberry", "q-btn-frog", "q-btn-blue", "q-btn-daisy"];
const IMG = "assets/img/quests/";
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const book = document.querySelector("[data-book]");
const pagesEl = book.querySelector("[data-pages]");
const ringsEl = book.querySelector("[data-rings]");
const nav = document.querySelector("[data-nav]");
const prevBtn = nav.querySelector("[data-prev]");
const nextBtn = nav.querySelector("[data-next]");
const countEl = nav.querySelector("[data-count]");
const status = document.querySelector("[data-status]");

/* ---------- little DOM helper ---------- */
function el(tag, cls, attrs = {}, children = []) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  for (const [k, v] of Object.entries(attrs)) { if (k === "text") n.textContent = v; else if (k === "html") n.innerHTML = v; else n.setAttribute(k, v); }
  n.append(...[].concat(children).filter(Boolean));
  return n;
}
const sticker = (name, w, h) => el("img", "sticker", { src: `${IMG}${name}.webp`, alt: "", width: w, height: h, "aria-hidden": "true", draggable: "false" });
const tape = (cls = "") => el("img", `tape ${cls}`.trim(), { src: "assets/img/home/tape-kraft.webp", alt: "", width: 300, height: 157, "aria-hidden": "true", draggable: "false" });
const pad = (n) => String(n).padStart(2, "0");

/* ---------- the rings (silver wire across the spine; the holes are punched in the pages) ---------- */
const RING_Y = [99, 260.5, 421];
function ringsSvg() {
  ringsEl.innerHTML = `
    <defs>
      <linearGradient id="wire" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#f0f0ea"/><stop offset=".45" stop-color="#a9a9a1"/><stop offset="1" stop-color="#55554f"/></linearGradient>
      <filter id="soft" x="-50%" y="-100%" width="200%" height="300%"><feGaussianBlur stdDeviation="1.6"/></filter>
    </defs>` + RING_Y.map((y) => `
    <g transform="translate(-75 ${y - 51.85})">
      <ellipse cx="383" cy="4.5" rx="11" ry="3" fill="#000" opacity=".12" filter="url(#soft)"/>
      <path d="M350.5 -0.4 C358 -3.2 372 -2.4 381 -0.4 C385 .4 388 1 389.4 2.4" fill="none" stroke="url(#wire)" stroke-width="2.3" stroke-linecap="round"/>
      <path d="M350.5 0.6 C359 -0.2 372 .2 381 1.4 C385 1.9 387.6 2.2 389 2.8" fill="none" stroke="#5e5e58" stroke-width=".9" stroke-linecap="round" opacity=".8"/>
      <path d="M353 -1.9 C361 -3.2 372 -2.8 379 -1.4" fill="none" stroke="#fff" stroke-width=".8" opacity=".9" stroke-linecap="round"/>
    </g>`).join("");
}

/* ---------- pages ---------- */
function introPage(count) {
  const legend = ["done", "in-progress", "next"].map((s) => el("li", "", {}, [el("span", `status-icon status-icon--${s}`, { "aria-hidden": "true" }), el("span", "", { text: STATUS_LABEL[s] })]));
  return el("div", "pg pg--intro", {}, [
    el("span", "pin", { "aria-hidden": "true" }),
    tape("tape--a"), tape("tape--b"),
    el("p", "kicker", { text: `${t("quests.kicker")}${count}${t("quests.kickerAfter")}` }),
    el("h2", "big", { html: t("quests.noteTitle") }),
    el("p", "text", { text: t("quests.noteText") }),
    el("p", "sub", { text: t("quests.noteSub") }),
    el("ul", "legend", { "aria-label": t("quests.statusGroup") }, legend),
    sticker("star-silver", 160, 144),
  ]);
}

function photoPage(q, i) {
  const fig = el("figure", "shot", {}, [tape(), el("span", "pin", { "aria-hidden": "true" })]);
  const hasImg = q.apercu?.url && q.statut !== "next";
  if (hasImg) {
    const img = el("img", "", { alt: q.apercu.alt || "", width: 720, height: 576, decoding: "async", draggable: "false" });
    img.src = q.apercu.ext === "gif" ? q.apercu.url : imageUrl(q.apercu, { width: 720, height: 576 });
    // LOCAL PREVIEW ONLY (never runs online): the new mockups, before they are uploaded to Sanity
    if (/^(127\.0\.0\.1|localhost)$/.test(location.hostname)) {
      const m = /gesture/i.test(q.slug || "") ? "gesture" : /tactus/i.test(q.slug || "") ? "tactus" : /memory/i.test(q.slug || "") ? "memory" : "";
      if (m) img.src = `${IMG}preview-${m}-mockup.jpg`;
    }
    if (i > 1) img.loading = "lazy";
    fig.prepend(img);
  } else fig.prepend(el("div", "soon", { text: t("quests.soon") }));
  return el("div", "pg pg--photo", {}, [
    el("span", "label", { text: t("quests.number", { n: pad(i + 1) }) }),
    fig,
    sticker(STICKERS[i % STICKERS.length], 140, 137),
    el("span", "num", { "aria-hidden": "true", text: pad(i + 1) }),
  ]);
}

function textPage(q, i) {
  const st = STATUS_LABEL[q.statut] ? q.statut : "in-progress";
  const links = el("div", "links");
  if (q.lien && st !== "next") links.append(el("a", "", { href: q.lien, target: "_blank", rel: "noopener", text: t("quests.view") }));
  if (q.slug) links.append(el("a", "", { href: `quest.html?q=${encodeURIComponent(q.slug)}`, text: t("quests.details") }));
  const body = el("div", "body", {}, [
    el("p", "line", {}, [el("span", `status-icon status-icon--${st}`, { "aria-hidden": "true" }), el("span", "", {}, [el("span", "sr-only", { text: `${STATUS_LABEL[st]}: ` }), q.description || ""])]),
    (q.outils || []).length ? el("p", "tools", { text: q.outils.join(" · ") }) : null,
    links,
  ]);
  return el("div", "pg pg--text", {}, [
    tape(),
    el("p", "kicker", { text: `${t("quests.number", { n: pad(i + 1) })} · ${STATUS_LABEL[st]}` }),
    el("h2", "title", {}, [el("span", "", { text: q.titre || "" })]),
    body,
    sticker(STICKERS[(i + 2) % STICKERS.length], 140, 137),
  ]);
}

function endPage() {
  return el("div", "pg pg--end", {}, [
    el("p", "big", { text: t("quests.more") }),
    el("p", "sub", { text: t("quests.moreSub") }),
    sticker("star-chrome-l", 160, 144),
  ]);
}

/* ---------- build ---------- */
let sheets = [];      // { el, front, back }
let total = 0;        // number of sheets = number of quests
let pos = 0;          // 0 … total: how many sheets are turned (fractions while turning)
let target = 0;
let raf = 0;

function face(cls, content) { return el("div", `face ${cls}`, {}, [content]); }

function build(quests) {
  total = quests.length;
  pagesEl.replaceChildren();
  pagesEl.append(el("div", "book__edge", { "aria-hidden": "true" }));
  pagesEl.append(el("div", "page page--left", {}, [face("face--l", introPage(total))]));
  pagesEl.append(el("div", "page page--right", {}, [face("face--r", endPage())]));
  sheets = quests.map((q, i) => {
    const front = face("face--r face--front", photoPage(q, i));
    const back = face("face--l face--back", textPage(q, i));
    const sheet = el("div", "sheet", {}, [front, back]);
    pagesEl.append(sheet);
    return { el: sheet, front, back };
  });
  pagesEl.append(el("div", "book__spine", { "aria-hidden": "true" }));
  ringsSvg();
  nav.hidden = false;
  render();
}

/* ---------- turning: pos → sheet angles ---------- */
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const ease = (x) => 1 - Math.pow(1 - x, 3);

function render() {
  sheets.forEach((s, j) => {
    const p = clamp(pos - j, 0, 1);
    const a = ease(p) * 180;                    // eased angle: the page lifts, then falls
    const shade = Math.sin((a * Math.PI) / 180);
    s.el.style.transform = `rotateY(${-a}deg)`;
    s.el.style.zIndex = a > 90 ? j + 1 : total - j + 1;
    s.front.style.setProperty("--shade", shade.toFixed(3));
    s.back.style.setProperty("--shade", shade.toFixed(3));
    // only the visible face can be reached with the keyboard
    s.front.inert = a > 90; s.back.inert = a <= 90;
  });
  const k = Math.round(pos);
  countEl.textContent = t("quests.nth", { n: pad(k + 1), total: pad(total + 1) });
  prevBtn.disabled = k <= 0; nextBtn.disabled = k >= total;
}

function animateTo(to) {
  target = clamp(Math.round(to), 0, total);
  cancelAnimationFrame(raf);
  if (reduceMotion) { pos = target; render(); return; }
  let last = performance.now();
  const step = (now) => {
    const dt = Math.min(48, now - last); last = now;
    pos += (target - pos) * (1 - Math.exp(-dt / 120));
    if (Math.abs(target - pos) < 0.002) { pos = target; render(); return; }
    render(); raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
}
function go(delta) {
  const to = clamp(Math.round(target) + delta, 0, total);
  if (to === Math.round(target) && Math.abs(pos - target) < 0.01) return;
  play("paper"); animateTo(to);
}

/* drag / swipe: the page follows the pointer; release = snap to the nearest page (flick = turn) */
let drag = null;
book.addEventListener("pointerdown", (e) => {
  if (e.button !== 0 || !sheets.length) return;
  cancelAnimationFrame(raf);
  drag = { x: e.clientX, y: e.clientY, pos, t: performance.now(), lastX: e.clientX, lastT: performance.now(), v: 0, moved: false, id: e.pointerId };
});
window.addEventListener("pointermove", (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  const dx = e.clientX - drag.x;
  if (!drag.moved && Math.abs(dx) < 6) return;
  if (!drag.moved) { drag.moved = true; book.classList.add("is-dragging"); book.setPointerCapture?.(e.pointerId); }
  const pageW = book.getBoundingClientRect().width / 2.02;
  pos = clamp(drag.pos - dx / pageW, 0, total);
  const now = performance.now(); drag.v = (e.clientX - drag.lastX) / Math.max(1, now - drag.lastT); drag.lastX = e.clientX; drag.lastT = now;
  render();
});
function endDrag(e) {
  if (!drag || (e && e.pointerId !== drag.id)) return;
  const d = drag; drag = null; book.classList.remove("is-dragging");
  if (!d.moved) {
    // a simple click: right half → next, left half → previous (links keep working)
    if (e && e.target.closest?.("a")) return;
    const r = book.getBoundingClientRect();
    if (e) go(e.clientX > r.left + r.width / 2 ? 1 : -1);
    return;
  }
  const flick = -d.v * 220;                    // px/ms → fraction of a page
  animateTo(pos + clamp(flick / 400, -1, 1) + (flick > 0 ? 0.25 : flick < 0 ? -0.25 : 0) * 0);
  play("paper");
}
window.addEventListener("pointerup", endDrag);
window.addEventListener("pointercancel", () => endDrag());
// a drag must not trigger the link under the pointer
book.addEventListener("click", (e) => { if (book.dataset.justDragged) { e.preventDefault(); e.stopPropagation(); } }, true);
window.addEventListener("pointerup", () => { if (drag?.moved) { book.dataset.justDragged = "1"; setTimeout(() => delete book.dataset.justDragged, 0); } }, true);

book.addEventListener("keydown", (e) => {
  if (e.key === "ArrowRight") { e.preventDefault(); go(1); } else if (e.key === "ArrowLeft") { e.preventDefault(); go(-1); }
  else if (e.key === "Home") { e.preventDefault(); animateTo(0); } else if (e.key === "End") { e.preventDefault(); animateTo(total); }
});
window.addEventListener("keydown", (e) => { if (e.target === document.body && (e.key === "ArrowRight" || e.key === "ArrowLeft")) go(e.key === "ArrowRight" ? 1 : -1); });
let wheelLock = 0;
window.addEventListener("wheel", (e) => {
  const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
  if (Math.abs(d) < 12 || performance.now() < wheelLock) return;
  wheelLock = performance.now() + 520; go(d > 0 ? 1 : -1);
}, { passive: true });
prevBtn.addEventListener("click", () => go(-1));
nextBtn.addEventListener("click", () => go(1));

/* ---------- load ---------- */
async function load() {
  status.textContent = t("quests.loading");
  try {
    const quests = await sanityQuery(QUERY);
    if (!quests.length) { status.textContent = t("quests.empty"); return; }
    build(quests);
    status.textContent = "";
  } catch (err) {
    console.error("[quests] Sanity fetch failed:", err);
    status.textContent = t("quests.error");
  }
}
initSoundToggle();
load();
if (/^(127\.0\.0\.1|localhost)$/.test(location.hostname)) window.__bookPos = (v) => { cancelAnimationFrame(raf); pos = v; render(); }; // local debugging only
