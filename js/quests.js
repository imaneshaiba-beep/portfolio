// Quests — lab notebook index. Experiments come from Sanity (`quest` documents); each one is a
// ruled row (number, title, description, status, thumbnail). The whole row opens the quest page.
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

const grid = document.querySelector("[data-grid]");
const status = document.querySelector("[data-status]");
const count = document.querySelector("[data-count]");
const template = document.getElementById("quest-template");
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function buildQuest(q, index) {
  const li = template.content.firstElementChild.cloneNode(true);
  const set = (field, value) => li.querySelectorAll(`[data-field="${field}"]`).forEach((el) => { el.textContent = value ?? ""; });
  const st = STATUS_LABEL[q.statut] ? q.statut : "in-progress";
  set("titre", q.titre);
  set("numero", `[${String(q.ordre ?? index + 1).padStart(2, "0")}]`); // same number as on the cover
  set("description", q.description);
  set("outils", (q.outils || []).join(" · "));
  set("statut", `${STATUS_LABEL[st]}: `);
  set("statut-label", STATUS_LABEL[st]);
  li.querySelector('[data-field="statut-icon"]').classList.add(`status-icon--${st}`);
  li.querySelector(".qi-status").setAttribute("aria-hidden", "true"); // the sr-only copy is read instead
  if (st === "next") li.classList.add("qi-row--next");
  const open = li.querySelector(".qi-open");
  if (q.slug) { open.href = `quest.html?q=${encodeURIComponent(q.slug)}`; open.setAttribute("aria-label", t("quests.viewAria", { t: q.titre })); }

  const img = li.querySelector('[data-field="apercu"]');
  if (q.apercu?.url && st !== "next") {
    img.src = q.apercu.ext === "gif" ? q.apercu.url : imageUrl(q.apercu, { width: 720, height: 576 });
    if (q.apercu.ext !== "gif") {
      img.srcset = [360, 560].map((w) => `${imageUrl(q.apercu, { width: w, height: w * 4 / 5 })} ${w}w`).join(", ") + `, ${img.src} 720w`;
      img.sizes = "(max-width: 56rem) 92vw, 336px";
    }
    img.alt = q.apercu.alt || "";
    if (index > 2) img.loading = "lazy";
    if (q.apercu.lqip) li.querySelector(".qi-thumb").style.setProperty("--lqip", `url("${q.apercu.lqip}")`);
  } else img.remove();
  return li;
}

function showMessage(title, hint, retry) {
  const li = document.createElement("li");
  li.className = "qi-message";
  const a = document.createElement("p"); a.textContent = title;
  const b = document.createElement("p"); b.className = "qi-message__hint"; b.textContent = hint;
  li.append(a, b);
  if (retry) {
    const btn = document.createElement("button");
    btn.type = "button"; btn.className = "works__retry"; btn.textContent = t("works.retry");
    btn.addEventListener("click", load, { once: true });
    li.append(btn);
  }
  grid.replaceChildren(li);
}

// rows slide in as they come into view
function reveal(rows) {
  if (reduceMotion || !("IntersectionObserver" in window)) { rows.forEach((r) => r.classList.add("is-in")); return; }
  const io = new IntersectionObserver((entries) => entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("is-in"); io.unobserve(e.target); } }), { rootMargin: "0px 0px -8% 0px" });
  rows.forEach((r) => io.observe(r));
}

async function load() {
  status.textContent = t("quests.loading");
  grid.setAttribute("aria-busy", "true");
  try {
    let quests = await sanityQuery(QUERY);
    // Preview only: quests.html?demo=6 shows placeholder rows to see the layout.
    const demo = parseInt(new URLSearchParams(location.search).get("demo"), 10);
    if (!quests.length && demo > 0) {
      const st = ["done", "in-progress", "next"];
      quests = Array.from({ length: demo }, (_, i) => ({ _id: `demo-${i}`, slug: `demo-${i}`, titre: `Experiment ${i + 1}`, statut: st[i % 3], description: "Placeholder — add your quests in Sanity.", outils: ["GSAP"] }));
    }
    grid.setAttribute("aria-busy", "false");
    count.textContent = quests.length;
    if (!quests.length) {
      showMessage(t("quests.emptyTitle"), t("quests.emptyText"));
      status.textContent = t("quests.empty");
      return;
    }
    const rows = quests.map(buildQuest);
    grid.replaceChildren(...rows);
    status.textContent = "";
    addMarkers(grid);
    reveal(rows);
  } catch (err) {
    console.error("[quests] Sanity fetch failed:", err);
    grid.setAttribute("aria-busy", "false");
    showMessage(t("quests.errorTitle"), t("works.checkConnection"), true);
    status.textContent = t("quests.error");
  }
}

addMarkers();
initSoundToggle();
grid.addEventListener("mouseover", (e) => {
  if (window.matchMedia("(hover: none)").matches) return;
  const c = e.target.closest(".qi-card");
  if (c && !c.contains(e.relatedTarget)) play("paper");
});
load();
