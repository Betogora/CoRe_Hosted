/* 1. Unterwegs auf dem Laptop: dieselbe Reise im Querformat. Links steht der Text, die Landschaft füllt das ganze Fenster. */
const SCHRITT = 640, BODEN = 700, FIGUR = { hallo: [0.68, 1.02], was: [0.42, 0.84], prob: [0.42, 0.84], fach: [0.7, 0.84], bereit: [0.68, 0.84], karte: [0, 0.84], karte2: [0, 0.84], tour: [0, 0.84], konto: [0, 0.84], plaene: [0, 0.72], danach: [0.68, 0.84] };
const PFOSTEN = 0.73, DINGX = 0.74, BLATT = { karte: 660, karte2: 660, tour: 660, konto: 540, plaene: 940 };
const blattBreit = (id) => id === "plaene" ? Math.min(940, W - 350) : BLATT[id], blattLinks = (id) => id === "plaene" ? W - blattBreit(id) - 40 : Math.round(W * 0.64 - BLATT[id] / 2);
const figX = (id) => { const f = FIGUR[id] || [0.47, 0.84]; return f[0] ? f[0] * W : clamp(blattLinks(id) / 2 + 10, 150, 330); };
/** Standorte je Seite; entfallene Seiten liegen auf halbem Weg. */
const orteVon = (S, s) => S.map((q, i) => { if (!q.aus?.(s)) return figX(q.id); return (figX(S[i - 1].id) + figX(S[i + 1].id)) / 2; });
/** Weltposition je Seite: so gewählt, dass der Fußweg der Figur zwischen zwei Seiten möglichst gleich lang bleibt. */
const wege = (S, s) => { const o = [0]; let j = 0; for (let i = 1; i < S.length; i++) { if (S[i].aus?.(s)) continue; o[i] = o[j] + clamp(SCHRITT - (figX(S[i].id) - figX(S[j].id)), 40, 1500); for (let k = j + 1; k < i; k++) o[k] = lerp(o[j], o[i], (k - j) / (i - j)); j = i; } return o; };
const HIMMEL = ["#fcf1d7", "#fcf1d7", "#d5e7f0", "#d5e7f0", "#f9d9c9", "#f9d9c9", "#d9f0ea", "#d9f0ea", "#c1dae7", "#f9cdb5", "#fbe6b4", "#d5e7f0", "#fcf1d7"], SCHILD = ["#ffffff", "#f6c453", "#f2a590", "#ffffff"];
const sp = (h, p = "", x = "") => `<div class="txt"><h2 data-e="0">${h}</h2>${p ? `<p data-e=".15">${p}</p>` : ""}${x}</div>`;
const los = (t = "Weiter", q = "") => `<div class="los" data-e=".3"><button type="button" class="w" data-next>${t}</button>${q}</div>`;
const leer = (id) => `<button type="button" class="ohneL" data-leer="${id}" data-e=".25">Ohne Antwort weiter</button>`;
const tafel = (s, key, o) => gruppe(key, o, (v, l, i, a) => `<button class="schild" ${a} data-e="${i * 0.05}" style="--f:${SCHILD[i]}"><span>${l}</span></button>`, s, "schilder");
const bogen = (id, inhalt, h) => `<div class="txt schmal"><h2 data-e="0" style="max-width:${blattLinks(id) - 80}px">${h}</h2></div><div class="c blatt" data-hoch data-e="0" style="left:${blattLinks(id)}px;width:${blattBreit(id)}px">${inhalt}</div>`;
const V = { id: 1, name: "Unterwegs", dauer: 2300, kurve: gehen, punkte: "kopf", figur: { colors: { pants: "#2c7da0" } },
  setzen(d, k, e) { if (e.dataset.hoch !== undefined) return `translateY(${Math.min(1, Math.abs(d) * 1.7) * 760}px)`; if (e.classList.contains("schild") || e.classList.contains("turmv")) { e.style.opacity = clamp((1 - Math.abs(d)) * 2.2); const w = B.welt[B.V.seiten.findIndex((q) => e.closest(".p").classList.contains("p-" + q.id))]; return `translateX(${w - along(B.welt, B.p)}px)`; } const m = Math.sign(d) * Math.min(1, Math.abs(d) * 2.1); e.style.opacity = clamp(1.25 - Math.abs(m) * 1.3); return `translateX(${m * W * 0.45 * (1 + k * 1.6)}px)`; },
  seiten: [
    { id: "hallo", n: "Begrüßung", html: (s) => sp("Schön, dass du da bist!", "Komm mit, wir gehen ein Stück zusammen. Wie heißt du?", nameFeld(s) + los("Komm mit", LOGIN)), an: (e, B) => { nameAn(e, B); B.mia?.talk(2.2, B.t); } },
    { id: "fach", n: "Fach", html: (s) => sp(FACH.q, "", fachWahl(s) + `<div class="los" data-e=".3">${fachWeiter(s)}${fachLink}</div>`), klick: fachKlick },
    { id: "sem", n: "Semester", html: (s) => sp(SEM.q, "", schritt(s) + los("Weiter", semLinks)) + turm(s, W * 0.74, BODEN, 1.12) },
    karteEins((s, v, h) => bogen("karte", karteHtml(s, v), h)),
    { id: "prob", n: "Problem", html: (s) => sp(PROB.q, "", leer("prob")) + tafel(s, "prob", PROB.o) },
    { id: "probR", n: "Antwort", aus: (s) => !s.prob, html: (s) => sp(...PROB.r[s.prob || "vergessen"], los()), an: (e, B) => B.mia.talk(2, B.t + 1.9) },
    karteZwei((s, v, h) => bogen("karte2", karteHtml(s, v), h)),
    tourSeite("Tour", (s) => bogen("tour", tourInhalt(s) + cta(), "Dein Stapel kann noch mehr")),
    { id: "was", n: "Methode", html: (s) => sp(WAS.q, "", leer("was")) + tafel(s, "was", WAS.o) },
    { id: "wasR", n: "Antwort", aus: (s) => !s.was, html: (s) => sp(...WAS.r[s.was || "neu"], los()), an: (e, B) => B.mia.talk(2, B.t + 1.9) },
    { id: "bereit", n: "Bereit?", html: (s) => sp(`Bereit${nm(s)}?`, "", los("Plan wählen")) },
    planSeite((s, h) => bogen("plaene", plaene(s), h)),
    kontoSeite((s, h, f) => bogen("konto", f, h)),
    { id: "danach", n: "App", html: (s) => sp(danachTitel(s), "", `<div class="c erst" data-e=".2">${danachInhalt(s.login ? { ...s, was: "neu" } : s)}</div>`) },
  ],
  szene(B) {
    const S = B.V.seiten, n = S.length; B.welt = wege(S, B.s); const alle = [{}, { was: "anki" }, { prob: "zeit" }, { was: "anki", prob: "zeit" }].map((s) => wege(S, s)), L = Math.max(...alle.map((o) => o[n - 1])) + W + 900, welle = (y, a, l, f) => { let d = `M-600 1000V${y}`, i = 0; for (let x = -600; x <= L; x += l) d += `Q${x + l / 2} ${y + (i++ % 2 ? a : -a)} ${x + l} ${y}`; return `<path d="${d}V1000Z" fill="${f}"/>`; };
    const zuf = (i) => { const x = Math.sin(i * 91.7 + 3.1) * 43758.5; return x - Math.floor(x); }, baum = (x, y, s, f) => `<g transform="translate(${x} ${y}) scale(${s})"><path d="M0 0V-92M0-52L-20-74M0-62L18-84" stroke="${INK}" stroke-width="8" stroke-linecap="round" fill="none"/><path d="${blob(0, -116, [44, 54, 48, 58, 50, 46, 56], 0.4)}" fill="${f}"/><path d="M0-70V-120M0-92L-16-108M0-100L14-116" stroke="${INK}" stroke-width="6" stroke-linecap="round" fill="none"/></g>`;
    let h = "", v = ""; for (let i = 0; i < L / 250; i++) h += baum(i * 250 - 200 + zuf(i) * 120, 604 + zuf(i + 9) * 16, 0.75 + zuf(i + 4) * 0.4, ["#2c8a6e", "#f2a590", "#74baa8", "#ef7d00"][i % 4]);
    const ix = (id) => S.findIndex((q) => q.id === id), frei = (x) => alle.every((o) => ["was", "wasR", "prob", "probR", "sem"].every((id) => Math.abs(x - o[ix(id)] - W * 0.74) > 200)); for (let i = 0; i < L / 430; i++) { const x = i * 430 + 60 + zuf(i) * 90; if (frei(x)) v += i % 2 ? plant({ x, y: BODEN + 6, s: 1, pot: ["#ef7d00", "#f2a590", "#f6c453"][i % 3] }) : books({ x, y: BODEN + 4, w: 122 }); }
    const G = (k, i, x = "") => `<g data-l="${k}" ${x}>${i}</g>`, o = B.oben || 0;
    B.sz.setAttribute("viewBox", `0 ${-o} ${W} ${H + o}`); B.sz.innerHTML = `<rect y="${-o}" width="${W}" height="${H + o}" data-sky/><path data-blob fill="#fff" opacity=".42"/><circle data-sonne r="66" fill="#f6c453"/><g data-pa>${dots(0, 0, 10, 8, 13, "#ef7d00", 2.7)}</g><g data-pb>${dots(0, 0, 9, 9, 13, "#2c7da0", 2.7)}</g>${G(0.3, welle(590, 44, 520, "#c4e7de"))}${G(0.55, h + welle(606, 32, 430, "#74baa8"))}${G(1, v)}${G(1, "", "data-dinge")}${G(1, welle(BODEN - 4, 8, 260, "#003049"))}`; B.vorn?.remove(); B.vorn = document.createElementNS(NS, "svg"); B.vorn.setAttribute("class", "vorn"); B.vorn.setAttribute("aria-hidden", "true"); B.vorn.setAttribute("viewBox", `0 ${-o} ${W} ${H + o}`); B.host.append(B.vorn);
    B.ebenen = [...B.sz.querySelectorAll("[data-l]")].map((e) => [e, +e.dataset.l]); B.mia = new Figur(B.V.figur); B.vorn.append(B.mia.el); B.dk = null; B.V.neu(B);
  },
  neu(B) { const g = B.sz.querySelector("[data-dinge]"), ix = (id) => B.V.seiten.findIndex((x) => x.id === id), s = B.s, key = [s.was, s.prob].join(), K = 1.32; if (key === B.dk) return; B.dk = key; B.welt = wege(B.V.seiten, s); g.innerHTML = "";
    B.pf = ["was", "prob"].map((id) => { const e = svgEl(`<path d="M${B.welt[ix(id)] + W * PFOSTEN} ${BODEN}V140" stroke="#8a4a12" stroke-width="18" stroke-linecap="round"/>`); g.append(e); return [e, ix(id)]; });
    B.dinge = [["was", "wasR", WAS.ding], ["prob", "probR", PROB.ding]].map(([k, id, map]) => { const d = new Ding(map[s[k] || Object.keys(map)[0]]), i = ix(id), w = svgEl(`<path d="${blob(0, -60, [130, 160, 128, 150, 136, 156])}" fill="#fff" opacity=".55"/>`); w.setAttribute("transform", `translate(${B.welt[i] + W * DINGX} ${BODEN - ({ koffer: 112, handy: 122, toaster: 100, birne: 118, sieb: 122, wolle: 104, wecker: 130, platte: 86 })[d.name] * K - 2}) scale(${K})`); w.append(d.el); g.append(w); d.i = i; d.w = w; d.k = k; return d; }); },
  bild(B, dt) {
    const p = B.p, S = B.V.seiten, t = B.t, orte = orteVon(S, B.s), x = along(orte, p), g = along(S.map((q) => (FIGUR[q.id] || [0, 0.84])[1]), p), welt = along(B.welt, p);
    B.ebenen.forEach(([e, k]) => e.setAttribute("transform", `translate(${(-welt * k).toFixed(1)} 0)`)); B.sz.querySelector("[data-sky]").setAttribute("fill", colorAlong(HIMMEL, p));
    B.sz.querySelector("[data-blob]").setAttribute("d", blob(along(S.map((_, i) => W * (i % 2 ? 0.3 : 0.7)), p), along(S.map((_, i) => 330 + (i * 67) % 120), p), [250, 310, 240, 320, 270, 290].map((r, i) => r + s_(t * 0.6 + i) * 12), p * 0.9));
    B.sz.querySelector("[data-pa]").setAttribute("transform", `translate(${along(S.map((q, i) => q.id === "bereit" ? Math.max(W * 0.64, 835) : W * [0.5, 0.88, 0.56][i % 3]), p)} ${along(S.map((_, i) => 110 + (i * 53) % 90), p)})`); B.sz.querySelector("[data-pb]").setAttribute("transform", `translate(${along(S.map((_, i) => W * [0.87, 0.55, 0.9][i % 3]), p)} ${along(S.map((_, i) => 250 + (i * 71) % 110), p)})`);
    const so = B.sz.querySelector("[data-sonne]"); so.setAttribute("cx", W * (0.93 - p * 0.012)); so.setAttribute("cy", 480 - Math.sin(p / (S.length - 1) * Math.PI) * 190);
    const id = S[B.i].id, akt = { hallo: "wave", was: "think", wasR: "point", prob: "think", probR: "point", fach: "think", sem: "point", karte: "think", tour: "point", bereit: "wave", konto: "wave", plaene: "think", danach: "cheer" }[id]; if (B.walk < 0.4) B.mia.do(akt); else B.mia.do("stand");
    B.mia.frame(t, dt, { x, y: BODEN + 2, s: g, d: B.dir < 0 && B.walk > 0.15 ? -1 : 1, dist: (welt + x) / 0.84, walk: B.walk });
    B.pf.forEach(([e, i]) => e.setAttribute("opacity", clamp((1 - Math.abs(p - i)) * 2.2)));
    B.dinge.forEach((d) => { d.w.setAttribute("opacity", B.s[d.k] ? clamp((1 - Math.abs(p - d.i)) * 2.2) : 0); d.to = p > d.i - 0.05 ? 1 : 0; if (Math.abs(p - d.i) < 1.2) d.frame(t, dt, B.look); });
  } };
