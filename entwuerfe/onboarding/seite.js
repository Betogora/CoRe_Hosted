/* Ansichtsseite: Reiter „Onboarding“ mit Handy und Laptop im Gleichlauf, Reiter „Klickpfad“ in pfad.js. */
const RUHE = matchMedia("(prefers-reduced-motion:reduce)").matches, $ = (x) => document.querySelector(x), $$ = (x) => [...document.querySelectorAll(x)];
document.body.innerHTML = `<header><h1>CoRe Onboarding</h1><div class="tabs" role="tablist" aria-label="Ansicht"><button type="button" role="tab" id="r-live" aria-controls="t-live" data-tab="live">Onboarding</button><button type="button" role="tab" id="r-pfad" aria-controls="t-pfad" data-tab="pfad">Klickpfad</button></div></header>
<main id="t-live" role="tabpanel" aria-labelledby="r-live"><div class="probe"><div class="handy"></div><div class="laptop"></div></div><button type="button" class="neu">Von vorn starten</button></main>
<main id="t-pfad" role="tabpanel" aria-labelledby="r-pfad" hidden></main>`;

/* Das echte Onboarding, als Handy und als Laptop */
const rahmen = {}, schrift = $("style").textContent.match(/base64,([^)]+)/)[1], dokument = (k, vorab = "") => SEITEN[k].replace("@@SCHRIFT@@", schrift).replace("<script>", `<script>${vorab}`);
/** Handy und Laptop zeigen immer dieselbe Seite mit denselben Antworten. Seitenwechsel laufen über settle(), alles innerhalb einer Seite wird als Klick oder Eingabe drüben wiederholt. */
let folgt = false; const anders = (k) => { const f = rahmen[k === "handy" ? "laptop" : "handy"]; return f?.bereit ? f.contentWindow : null; }, still = (fn) => { if (folgt) return; folgt = true; try { fn(); } finally { folgt = false; } };
const stelle = (w, j, s) => { const B = w.B; B.s = { ...s }; B.i = j; B.ruhe(); B.drop(0); B.V.neu?.(B); B.settle(); };
const ziel = (B) => B.warte ?? B.i, gleiche = (von, nach) => still(() => { const A = von.B, Z = nach.B, id = A.V.seiten[A.i].id, j = Z.V.seiten.findIndex((s) => s.id === id); if (j === ziel(Z)) { Z.s = { ...A.s }; return; } if (nach.pause) return stelle(nach, j, A.s); Z.s = { ...A.s }; clearTimeout(Z.gleich); Z.V.neu?.(Z); Z.cache.forEach((c, i) => { if (i !== Z.a && i !== Z.b) { c.el.remove(); Z.cache.delete(i); } }); Z.go(j); });
const kopple = (k) => { const w = rahmen[k].contentWindow, B = w.B, settle = B.settle.bind(B), back = B.back.bind(B); B.settle = () => { settle(); const z = anders(k); if (z) gleiche(w, z); };
  B.back = () => { const vor = ziel(B); back(); const z = anders(k); if (z && ziel(B) === vor && B.i) still(() => z.B.back()); }; w.melde = (fn, x) => anders(k)?.[fn](x);
  const seite = (x) => x.B.cache.get(x.B.i)?.el, gegen = (e, art) => { const z = anders(k), hier = seite(w); if (!z || !hier?.contains(e)) return null; const mein = [...hier.querySelectorAll(art)], dort = [...seite(z).querySelectorAll(art)], sig = (x) => JSON.stringify(x.dataset) + (x.name || (art === "input" ? x.getAttribute("aria-label") : "") || ""), g = mein.filter((x) => sig(x) === sig(e)).indexOf(e); return dort.filter((x) => sig(x) === sig(e))[g] || null; };
  let partner = null, stand = 0; w.addEventListener("click", (e) => { partner = null; if (!e.isTrusted) return; const b = e.target.closest?.("button"); if (!b || b.matches(".zur,.ueb")) return; stand = ziel(B); partner = gegen(b, "button"); }, true);
  w.addEventListener("click", (e) => { const p = partner; partner = null; if (!e.isTrusted || !p || ziel(B) !== stand) return; const z = anders(k); if (z) still(() => { if (z.B.a !== z.B.b) z.B.ruhe(); z.B.gezogen = 0; p.click(); }); });
  w.addEventListener("input", (e) => { if (!e.isTrusted) return; const p = gegen(e.target, "input"); if (p) still(() => { p.value = e.target.value; p.dispatchEvent(new (p.ownerDocument.defaultView.Event)("input", { bubbles: true })); }); }, true);
  const z = anders(k); if (z) gleiche(z, w); };
const lade = (k) => { const f = document.createElement("iframe"); f.title = k === "handy" ? "Onboarding auf dem Handy" : "Onboarding auf dem Laptop"; f.srcdoc = dokument(k); f.onload = () => { f.bereit = true; f.contentWindow.pause = tab !== "live"; kopple(k); }; rahmen[k] = f; $("." + k).append(f); };
const imBlick = { handy: true, laptop: true }, pausen = () => Object.entries(rahmen).forEach(([k, f]) => { if (f.bereit) f.contentWindow.pause = tab !== "live" || !imBlick[k]; });
new IntersectionObserver((l) => { l.forEach((x) => { imBlick[x.target.className] = x.isIntersecting; }); pausen(); }, { rootMargin: "200px" }).observe($(".handy"));
$(".neu").onclick = () => { const w = rahmen.handy.contentWindow; still(() => Object.values(rahmen).forEach((f) => stelle(f.contentWindow, 0, {}))); w.focus(); };
/** Springt in beiden Ansichten zu einem Zustand aus dem Klickpfad. */
const springe = (id, s, tu) => { zeigTab("live"); still(() => Object.values(rahmen).forEach((f) => { const w = f.contentWindow, j = w.B.V.seiten.findIndex((x) => x.id === id); stelle(w, j, s); w.B.frame(0.02); (tu || []).forEach((q) => w.B.cache.get(j).el.querySelector(q)?.click()); })); scrollTo({ top: 0, behavior: RUHE ? "auto" : "smooth" }); };

let tab = "live"; const zeigTab = (n) => { tab = n; $$("[data-tab]").forEach((b) => { const an = b.dataset.tab === n; b.setAttribute("aria-selected", an); b.tabIndex = an ? 0 : -1; }); ["live", "pfad"].forEach((k) => { $("#t-" + k).hidden = k !== n; $("#t-" + k).inert = k !== n; }); pausen(); if (n === "pfad") pfadAuf(); scrollTo(0, 0); };
$(".tabs").onclick = (e) => { const b = e.target.closest("[data-tab]"); if (b) zeigTab(b.dataset.tab); }; $(".tabs").onkeydown = (e) => { if (!/^Arrow(Left|Right)$/.test(e.key)) return; const n = tab === "live" ? "pfad" : "live"; zeigTab(n); $("#r-" + n).focus(); };

