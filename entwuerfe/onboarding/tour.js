/* „Dein Stapel kann noch mehr“: Tabs wie CoreTabs der App, darunter die vier Ansichten nebeneinander in einer Bahn. Beim Wischen folgt die Bahn dem Finger, ein kurzer Wisch genügt für den nächsten Tab. */
const MINUS = "<path d='M5 12h14'/>", PLUS = "<path d='M5 12h14M12 5v14'/>";
const FEAT = { sum: "Zusammenfassung", map: "Mindmap", quiz: "Quiz", plan: "Prüfungsplan" };
const reihe = (s) => { const f = { ueberblick: ["map", "sum"], zeit: ["plan", "quiz"], monoton: ["quiz", "sum"], vergessen: ["quiz", "sum"] }[s.prob] || ["sum", "map"]; return [...f, ...["sum", "map", "quiz", "plan"].filter((x) => !f.includes(x))]; };

/* Quiz: Maße, Farben und Zustände aus ChoiceOptionList und QuizRun. */
const URTEIL = { ok: "<circle cx='12' cy='12' r='10'/><path d='m9 12 2 2 4-4'/>", no: "<circle cx='12' cy='12' r='10'/><path d='m15 9-6 6M9 9l6 6'/>" };
const quiz = (s) => { const [q, o, r] = QUIZ[s.fach || "rest"]; return `<div class="cq"><div class="cq-f"><span aria-hidden="true">1</span><h4>${q}</h4></div><div class="cq-l" role="group" aria-label="Antwortoptionen">${o.map((x, i) => `<button type="button" data-quiz="${i === r ? 1 : 0}" data-tone="idle" aria-pressed="false"><b aria-hidden="true">${"ABC"[i]}</b><span>${x}</span><i aria-hidden="true"></i></button>`).join("")}</div></div>`; };
/** Erst die Auswahl wie in der App, einen Moment später die Auflösung. */
const quizWahl = (b) => { const g = b.parentElement, alle = [...g.querySelectorAll("button")]; alle.forEach((x) => { x.dataset.tone = x === b ? "selected" : "idle"; x.setAttribute("aria-pressed", x === b); }); clearTimeout(g.zeit);
  g.zeit = setTimeout(() => alle.forEach((x) => { const richtig = x.dataset.quiz === "1", ton = richtig ? (x === b ? "correct" : "missed") : x === b ? "wrong" : "muted"; x.dataset.tone = ton; x.disabled = true; if (ton !== "muted") x.querySelector("i").outerHTML = `<i class="urteil">${I(URTEIL[richtig ? "ok" : "no"], 16, 2)}</i><span class="nur-vor">${richtig ? "richtig" : "falsch"}</span>`; }), RUHIG || window.pause ? 0 : 600); };

/* Prüfungsplan nach dem Prüfungsmodus der App: Prüfungstag und Lerntage wählen, die Karten verteilen sich neu. */
const STOFF = 120, TAGE = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"], heuteTag = () => (new Date().getDay() + 6) % 7;
const planung = (s) => { const t = heuteTag(), ex = s.pruef ?? t + 17, frei = s.frei ?? (ex - t < 7 ? [] : [6]), tage = Array.from({ length: ex - t }, (_, i) => t + i).filter((i) => !frei.includes(i % 7)), lang = (i) => { const d = new Date(); d.setDate(d.getDate() + i - t); return d.toLocaleDateString("de-DE", { day: "numeric", month: "long" }); };
  return { t, ex, frei, tage: ex - t, je: tage.length ? Math.ceil(STOFF / tage.length) : 0, letzter: tage.at(-1), lang }; };
const pruefplan = (s) => { const P = planung(s); return `<div class="pp"><div class="pp-k"><p><b>${fachOf(s).deck}</b><span>${P.lang(P.ex)}</span></p><div class="pp-z"><strong>${P.tage}</strong><span class="pp-v"><button type="button" data-schritt="-1" aria-label="Prüfung einen Tag früher">${I(MINUS, 30, 2.2)}</button><button type="button" data-schritt="1" aria-label="Prüfung einen Tag später">${I(PLUS, 30, 2.2)}</button></span></div><h5>${P.tage === 1 ? "Tag" : "Tage"} bis zur Prüfung</h5></div>
  <div class="pp-l"><h6>Lerntage</h6><div role="group" aria-label="Lerntage">${TAGE.map((d, i) => `<button type="button" data-frei="${i}" aria-pressed="${!P.frei.includes(i)}">${d}</button>`).join("")}</div></div><dl><div><dt>Neue Karten am Tag</dt><dd>${P.je || "–"}</dd></div><div><dt>Letzte neue Karte</dt><dd>${P.letzter == null ? "–" : P.lang(P.letzter)}</dd></div></dl></div>`; };
const ansicht = (k, s) => ({ sum: () => summe(s), map: () => mindmap(s), quiz: () => quiz(s), plan: () => pruefplan(s) })[k]();

const tourInhalt = (s) => { const r = reihe(s); return `<div class="tourk"><div class="ctabs" data-e=".1"><div role="tablist" aria-label="Funktionen">${r.map((k, i) => `<button type="button" role="tab" id="tab-${k}" aria-controls="feld-${k}" data-f="${k}" data-label="${FEAT[k]}" aria-selected="${!i}" tabindex="${i ? -1 : 0}">${FEAT[k]}</button>`).join("")}</div></div><div class="bahn" data-e=".4"><div class="schiene">${r.map((k, i) => `<div class="c fz" role="tabpanel" id="feld-${k}" aria-labelledby="tab-${k}" data-feld="${k}"${i ? " inert" : ""}>${ansicht(k, s)}</div>`).join("")}</div></div></div>`; };
/** Die Lage steht in Prozent und macht so jede Vergrößerung der Bühne mit, `zug` sind Pixel dazu. */
const lege = (el, i, zug = 0, weich = false) => { const b = el.querySelector(".schiene"); b.style.transition = weich && !RUHIG ? "" : "none"; b.style.transform = `translate3d(calc(${-100 * i}% + ${zug}px),0,0)`; };
const tabJetzt =(el) => el.querySelector("[data-f][aria-selected=true]")?.dataset.f;
/** Rand der Tabzeile ausblenden, wo sie weitergeht, und den gewählten Tab in den sichtbaren Teil holen. */
const tabRand = (el) => { const l = el.querySelector("[role=tablist]"), h = l.parentElement; h.toggleAttribute("data-anfang", l.scrollLeft > 1); h.toggleAttribute("data-ende", l.scrollLeft + l.clientWidth < l.scrollWidth - 1); };
const tabMarke = (el, B, k) => { el.querySelectorAll("[data-f]").forEach((b) => { const an = b.dataset.f === k; b.setAttribute("aria-selected", an); b.tabIndex = an ? 0 : -1; }); el.querySelectorAll("[data-feld]").forEach((f) => { f.inert = f.dataset.feld !== k; }); B.s.tab = { k, prob: B.s.prob };
  const l = el.querySelector("[role=tablist]"), t = l.querySelector("[aria-selected=true]"), rand = 48; if (t.offsetLeft - rand < l.scrollLeft) l.scrollLeft = Math.max(0, t.offsetLeft - rand); else if (t.offsetLeft + t.offsetWidth + rand > l.scrollLeft + l.clientWidth) l.scrollLeft = t.offsetLeft + t.offsetWidth + rand - l.clientWidth; tabRand(el); };
/** Tippen wechselt sofort und blendet ein, ohne an den Ansichten dazwischen vorbeizufahren. */
const zeigFunktion = (el, B, k, sofort) => { const neu = tabJetzt(el) !== k; tabMarke(el, B, k); lege(el, reihe(B.s).indexOf(k));
  if (neu && !sofort && !RUHIG) el.querySelector(`[data-feld=${k}]`).firstElementChild.animate([{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }], { duration: 220, easing: "cubic-bezier(.2,.8,.2,1)" }); };
/** Von der anderen Ansicht gemeldeter Tab nach dem Wischen. */
window.tourStand = (k) => { const B = window.B, el = B.cache.get(B.i)?.el; if (el?.querySelector(".bahn") && tabJetzt(el) !== k) zeigFunktion(el, B, k); };
/** Ziehen mit Finger oder Maus: Weg oder Tempo entscheiden über den Wechsel, an den Enden gibt die Bahn nur etwas nach. */
const bahnZug = (el, B) => { const b = el.querySelector(".bahn"), schiene = b.firstElementChild; b.onpointerdown = (e) => { if (e.button || !e.isPrimary || e.target.closest("[data-m]")) return;
  const r = reihe(B.s), i = r.indexOf(tabJetzt(el)), z = b.getBoundingClientRect().width / b.clientWidth, x0 = e.clientX, y0 = e.clientY, anfang = new DOMMatrix(getComputedStyle(schiene).transform).m41 + i * b.clientWidth; let an = false, d = 0, spur = [[e.timeStamp, 0]];
  const zug = (v) => { d = (v.clientX - x0) / z; const dy = Math.abs(v.clientY - y0) / z; if (!an) { if (dy > 8 && dy > Math.abs(d)) return fort(); if (Math.abs(d) < 8) return; an = true; b.classList.add("zieht"); b.setPointerCapture(e.pointerId); }
    spur = [...spur.filter(([t]) => v.timeStamp - t < 90), [v.timeStamp, d]]; lege(el, i, anfang + d * ((i === 0 && d > 0) || (i === r.length - 1 && d < 0) ? 0.3 : 1)); };
  const fort = () => { b.removeEventListener("pointermove", zug); b.removeEventListener("pointerup", los); b.removeEventListener("pointercancel", los); };
  const los = (v) => { fort(); if (!an) return; b.classList.remove("zieht"); B.gezogen = performance.now(); const [t0, d0] = spur[0], tempo = (d - d0) / Math.max(1, v.timeStamp - t0), weiter = v.type === "pointerup" && (Math.abs(d) > b.clientWidth * 0.16 || (Math.abs(tempo) > 0.35 && tempo * d > 0)), n = clamp(i - (weiter ? Math.sign(d) : 0), 0, r.length - 1);
    lege(el, n, 0, true); if (n !== i) { tabMarke(el, B, r[n]); window.melde?.("tourStand", r[n]); } };
  b.addEventListener("pointermove", zug); b.addEventListener("pointerup", los); b.addEventListener("pointercancel", los); }; };
const neuPlan = (el, B, fokus) => { const f = el.querySelector("[data-feld=plan]"); f.innerHTML = pruefplan(B.s); if (el.contains(document.activeElement) || document.activeElement === document.body) f.querySelector(fokus)?.focus({ preventScroll: true }); };
const tourSeite = (n, bau) => ({ id: "tour", n, html: bau,
  an(el, B) { const l = el.querySelector("[role=tablist]"); if (!l.onscroll) { mmZieh(el.querySelector(".mm"), B); bahnZug(el, B); l.onscroll = () => tabRand(el);
      l.onkeydown = (e) => { const r = reihe(B.s), i = r.indexOf(tabJetzt(el)), z = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: r.length - 1 }[e.key]; if (z === undefined) return; e.preventDefault(); e.stopPropagation(); const k = r[(z + r.length) % r.length]; zeigFunktion(el, B, k); window.melde?.("tourStand", k); el.querySelector(`[data-f=${k}]`).focus({ preventScroll: true }); }; }
    zeigFunktion(el, B, B.s.tab && B.s.tab.prob === B.s.prob ? B.s.tab.k : reihe(B.s)[0], true); },
  klick(el, B, b) { const D = b.dataset, s = B.s;
    if (D.f) zeigFunktion(el, B, D.f);
    if ("quiz" in D) quizWahl(b);
    if ("schritt" in D) { const P = planung(s); s.pruef = clamp(P.ex + +D.schritt, P.t + 1, P.t + 99); neuPlan(el, B, `[data-schritt="${D.schritt}"]`); }
    if ("frei" in D) { const alt = planung(s).frei, f = alt.includes(+D.frei) ? alt.filter((x) => x !== +D.frei) : [...alt, +D.frei]; if (f.length < 7) s.frei = f; neuPlan(el, B, `[data-frei="${D.frei}"]`); }
    if ("auf" in D) { const auf = b.getAttribute("aria-expanded") !== "true"; b.setAttribute("aria-expanded", auf); b.closest(".sumc").classList.toggle("offen", auf); b.firstElementChild.textContent = auf ? "Weniger anzeigen" : "Alles anzeigen"; } } });
