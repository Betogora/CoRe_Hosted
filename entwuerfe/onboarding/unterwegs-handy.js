/* 1. Unterwegs: eine durchgehende Landschaft, Schritte und Boden laufen im selben Takt. */
const SCHRITT = 360, MS = 0.56, BODEN = 716;
const ZIEL = { hallo: 196, was: 78, wasR: 92, prob: 78, probR: 92, fach: 84, bereit: 150, danach: 290 };
const HIMMEL = ["#fcf1d7", "#fcf1d7", "#d5e7f0", "#d5e7f0", "#f9d9c9", "#f9d9c9", "#d9f0ea", "#d9f0ea", "#c1dae7", "#f9cdb5", "#fbe6b4", "#d5e7f0", "#f6f7f8"];
const SCHILD = ["#ffffff", "#f6c453", "#f2a590", "#ffffff", "#c4e7de"];
const schilder = (s, key, o) => gruppe(key, o, (v, l, i, a) => `<button class="schild" ${a} data-e="${0.12 + i * 0.16}" style="--f:${SCHILD[i]}"><span>${l}</span></button>`, s, "schilder");
const karteV1 = (s, v, h) => echt() ? blatt(karteHtml(s, v), h) : `<div class="txt" style="right:40px;top:92px"><h2 data-e="0" style="font-size:27px">${h}</h2></div><div class="fkp" data-e=".35">${karteHtml(s, v)}</div>`;
const V = { id: 1, name: "Unterwegs", dauer: 1900, kurve: gehen, fenster: 2.1, punkte: "kopf", figur: { colors: { pants: "#2c7da0" } },
  lead: "Du gehst durch eine Landschaft und hast eine Begleitung. Fragen stehen auf Wegweisern, deine Antworten stehen als schräge Dinge am Wegrand.",
  fakten: [["Ablauf", "Auf jede Antwort folgt eine eigene Seite"], ["Karten", "Zwei direkt nacheinander, wie in der App"], ["Fortschritt", "Punkte oben in der Mitte"], ["Besonders", "Karten, Konto und Pläne kommen als Blatt von unten"]],
  seiten: [
    { id: "hallo", n: "Begrüßung", html: (s) => kopfText("Schön, dass du da bist!", "Komm mit, wir gehen ein Stück zusammen. Wie heißt du?") + `<div class="nampos">${nameFeld(s)}</div>` + cta("Komm mit", LOGIN), an: (e, B) => { nameAn(e, B); B.mia?.talk(2.2, B.t); } },
    { id: "fach", n: "Was lernst du gerade?", html: (s) => kopfText(FACH.q) + fachWahl(s) + `<div class="cta" data-e=".5">${fachWeiter(s)}${fachLink}</div>`, klick: fachKlick },
    { id: "sem", n: "In welchem Semester bist du?", html: (s) => kopfText(SEM.q) + schritt(s) + turm(s, 292, 716, 0.72) + cta("Weiter", semLinks) },
    karteEins(karteV1),
    { id: "prob", n: "Was stört dich beim Lernen?", html: (s) => kopfText(PROB.q) + schilder(s, "prob", PROB.o) + ohneAntwort("prob") },
    { id: "probR", n: "Antwort auf dein Problem", aus: (s) => !s.prob, html: (s) => kopfText(...PROB.r[s.prob || "vergessen"]) + cta(), an: (e, B) => B.mia.talk(2, B.t + 1.6) },
    karteZwei(karteV1),
    tourSeite("Was dein Stapel noch kann", (s) => blatt(tourInhalt(s) + cta(), "Dein Stapel kann noch mehr")),
    { id: "was", n: "Womit hast du bisher gelernt?", html: (s) => kopfText(WAS.q) + schilder(s, "was", WAS.o) + ohneAntwort("was") },
    { id: "wasR", n: "Antwort auf deine Methode", aus: (s) => !s.was, html: (s) => kopfText(...WAS.r[s.was || "neu"]) + cta(), an: (e, B) => B.mia.talk(2, B.t + 1.6) },
    { id: "bereit", n: "Bereit?", html: (s) => kopfText(`Bereit${nm(s)}?`) + cta("Plan wählen"), an: (e, B) => B.mia.talk(1.4, B.t + 1.7) },
    planSeite((s, h) => blatt(plaene(s), h, "think")),
    kontoSeite((s, h, f) => blatt(f, h, "wave")),
    { id: "danach", n: "Erste Seite in der App", html: (s) => `<div class="txt"><h2 data-e="0">${danachTitel(s)}</h2><div class="c erst" data-e=".2">${danachInhalt(s.login ? { ...s, was: "neu" } : s)}</div></div>` },
  ],
  szene(B) {
    const n = B.V.seiten.length, L = n * SCHRITT + 900, welle = (y, a, l, f) => { let d = `M-500 900V${y}`; for (let x = -500; x <= L; x += l) d += `Q${x + l / 2} ${y + (x / l % 2 ? a : -a)} ${x + l} ${y}`; return `<path d="${d}V900Z" fill="${f}"/>`; };
    const zuf = (i) => { const x = Math.sin(i * 91.7 + 3.1) * 43758.5; return x - Math.floor(x); }, baum = (x, y, s, f) => `<g data-baum transform="translate(${x} ${y}) scale(${s})"><path d="M0 0V-92M0-52L-20-74M0-62L18-84" stroke="${INK}" stroke-width="8" stroke-linecap="round" fill="none"/><g data-krone><path d="${blob(0, -116, [44, 54, 48, 58, 50, 46, 56], 0.4)}" fill="${f}"/><path d="M0-70V-120M0-92L-16-108M0-100L14-116" stroke="${INK}" stroke-width="6" stroke-linecap="round" fill="none"/></g></g>`;
    let h = "", m = "", v = ""; for (let i = 0; i < n * 3; i++) h += baum(i * 236 - 120 + zuf(i) * 90, 610 + zuf(i + 9) * 16, 0.55 + zuf(i + 4) * 0.25, ["#2c8a6e", "#f2a590", "#74baa8", "#ef7d00"][i % 4]);
    const frei = (x) => !["wasR", "probR", "sem"].some((id) => { const w = B.V.seiten.findIndex((q) => q.id === id) * SCHRITT; return x > w + 90 && x < w + 420; }); for (let i = 0; i < n * 2; i++) if (frei(i * 330)) v += i % 3 === 0 ? plant({ x: i * 330 - 60 + zuf(i) * 60, y: BODEN + 6, s: 0.72, pot: ["#ef7d00", "#f2a590", "#f6c453"][i % 3] }) : i % 3 === 1 ? books({ x: i * 330 + zuf(i) * 50, y: BODEN + 4, w: 92 }) : "";
    const G = (k, i) => `<g data-l="${k}">${i}</g>`;
    B.sz.innerHTML = `<rect width="390" height="844" data-sky/><path data-blob/><circle data-sonne r="50" fill="#f6c453"/><g data-l=".12" data-punkte>${Array.from({ length: n + 3 }, (_, i) => dots(i * 260 + 40, 300 + (i * 97) % 130, 8, 7, 11, i % 2 ? "#2c7da0" : "#ef7d00", 2.3)).join("")}</g>${G(0.3, welle(600, 34, 300, "#c4e7de"))}${G(0.55, h + welle(612, 26, 260, "#74baa8"))}<g data-l="1" data-dinge></g>${G(1, welle(BODEN - 4, 7, 210, "#003049"))}<g data-mia></g>${G(1.25, "")}`;
    B.ebenen = [...B.sz.querySelectorAll("[data-l]")].map((e) => [e, +e.dataset.l]); B.mia = new Figur(B.V.figur); B.sz.querySelector("[data-mia]").append(B.mia.el); B.deko = v; B.V.neu(B);
  },
  neu(B) { const g = B.sz.querySelector("[data-dinge]"), ix = (id) => B.V.seiten.findIndex((x) => x.id === id), s = B.s; const key = [s.was, s.prob].join(); if (key === B.dk) return; B.dk = key;
    g.innerHTML = `<g>${B.deko.replace(/<g transform="translate\(([-\d.]+)/g, (m, x) => { const pos = +x, k = pos / SCHRITT; return m; })}</g>`; B.dinge = [["was", "wasR", WAS.ding], ["prob", "probR", PROB.ding]].map(([k, id, map]) => { const d = new Ding(map[s[k] || Object.keys(map)[0]]), i = ix(id), w = svgEl(`<path d="${blob(0, -70, [120, 150, 118, 140, 126, 146])}" fill="#fff" opacity=".55"/>`); w.setAttribute("transform", `translate(${i * SCHRITT + 276} ${BODEN - ({ koffer: 112, handy: 122, toaster: 100, birne: 118, tarn: 118, sieb: 122, wolle: 104, wecker: 130, platte: 86 })[d.name] * 0.86 - 2}) scale(.86)`); w.append(d.el); g.append(w); d.i = i; d.w = w; d.k = k; return d; });
    const pf = (id, hh) => `<path d="M${ix(id) * SCHRITT + 236} ${BODEN}V${hh}" stroke="#8a4a12" stroke-width="14" stroke-linecap="round"/>`; g.insertAdjacentHTML("beforeend", pf("was", 190) + pf("prob", 190)); },
  bild(B, dt) { { const b = B.V.seiten.findIndex((x) => x.id === "bereit"), d = Math.min(Math.abs(B.p - b), Math.abs(B.p - b + 1)); B.sz.querySelector("[data-punkte]").setAttribute("opacity", clamp(d * 1.6)); }
    const p = B.p, S = B.V.seiten, t = B.t, x = along(S.map((q) => ZIEL[q.id] ?? 92), p), welt = p * SCHRITT; B.ebenen.forEach(([e, k]) => e.setAttribute("transform", `translate(${(-welt * k).toFixed(1)} 0)`));
    B.sz.querySelector("[data-sky]").setAttribute("fill", colorAlong(HIMMEL, p)); const bl = B.sz.querySelector("[data-blob]"); bl.setAttribute("d", blob(along(S.map((_, i) => i % 2 ? 60 : 340), p), along(S.map((_, i) => 380 + (i * 67) % 140), p), [150, 180, 140, 190, 160, 170].map((r, i) => r + s_(t * 0.6 + i) * 8), p * 0.9)); bl.setAttribute("fill", "#fff"); bl.setAttribute("opacity", ".42");
    const so = B.sz.querySelector("[data-sonne]"); so.setAttribute("cx", 320 - p * 16); so.setAttribute("opacity", clamp(Math.abs(p - S.findIndex((q) => q.id === "bereit")) * 1.8)); so.setAttribute("cy", 520 - Math.sin(p / (S.length - 1) * Math.PI) * 60);
    const id = S[B.i].id, akt = { hallo: "wave", was: "think", wasR: "point", prob: "think", probR: "point", fach: "think", sem: "point", bereit: "stand" }[id] || "stand"; if (B.walk < 0.4 || akt === "stand") B.mia.do(B.walk > 0.5 ? "stand" : akt);
    B.mia.frame(t, dt, { x, y: BODEN + 2, s: MS, d: B.dir < 0 && B.walk > 0.15 ? -1 : 1, dist: (welt + x - 200) / MS, walk: B.walk });
    B.dinge.forEach((d) => { d.w.setAttribute("opacity", B.s[d.k] ? clamp(2 - Math.abs(p - d.i) * 1.9) : 0); d.to = B.i === d.i && Math.abs(p - d.i) < 0.05 ? 1 : p > d.i ? 1 : 0; if (Math.abs(p - d.i) < 1.2) d.frame(t, dt, B.look); });
  } };

