/* 1. Unterwegs auf dem Laptop: dieselbe Reise im Querformat. Links steht der Text, die Landschaft füllt das ganze Fenster. */
const BODEN = 700, FIGUR = { hallo: [0.68, 1.02], was: [0.42, 0.84], prob: [0.42, 0.84], fach: [0.7, 0.84], bereit: [0.68, 0.84], karte: [0, 0.84], karte2: [0, 0.84], tour: [0, 0.84], konto: [0, 0.84], plaene: [0, 0.72], post: [0.68, 0.84], danach: [0.68, 0.84] };
const PFOSTEN = 0.73, DINGX = 0.74, BLATT = { karte: 660, karte2: 660, tour: 660, konto: 540, plaene: 940 };
const blattBreit = (id) => id === "plaene" ? Math.min(940, W - 350) : BLATT[id], blattLinks = (id) => id === "plaene" ? W - blattBreit(id) - 40 : Math.round(W * 0.64 - BLATT[id] / 2);
const figX = (id) => { const f = FIGUR[id] || [0.47, 0.84]; return f[0] ? f[0] * W : clamp(blattLinks(id) / 2 + 10, 150, 330); };
const SCHILD = ["#ffffff", "#f6c453", "#f2a590", "#ffffff"];
const sp = (h, p = "", x = "") => `<div class="txt"><h2 data-e="0">${h}</h2>${p ? `<p data-e=".15">${p}</p>` : ""}${x}</div>`;
const los = (t = "Weiter", q = "") => `<div class="los" data-e=".3"><button type="button" class="w" data-next>${t}</button>${q}</div>`;
const leer = (id) => `<button type="button" class="ohneL" data-leer="${id}" data-e=".25">Ohne Antwort weiter</button>`;
const tafel = (s, key, o) => gruppe(key, o, (v, l, i, a) => `<button class="schild" ${a} data-e="${i * 0.05}" style="--f:${SCHILD[i]}"><span>${l}</span></button>`, s, "schilder");
const bogen = (id, inhalt, h) => `<div class="txt schmal"><h2 data-e="0" style="max-width:${blattLinks(id) - 80}px">${h}</h2></div><div class="c blatt" data-hoch data-e="0" style="left:${blattLinks(id)}px;width:${blattBreit(id)}px">${inhalt}</div>`;
const V = { punkte: true,
  seiten: [
    { id: "hallo", n: "Begrüßung", html: (s) => sp("Schön, dass du da bist!", "Ich begleite dich durch CoRe. Wie darf ich dich nennen?", nameFeld(s) + los("Komm mit", LOGIN)), an: (e, B) => { nameAn(e, B); B.mia?.talk(2.2, B.t); } },
    { id: "fach", n: "Fach", html: (s) => sp(FACH.q, "", fachWahl(s) + `<div class="los" data-e=".3">${fachWeiter(s)}${fachLink}</div>`), klick: fachKlick },
    { id: "sem", n: "Semester", html: (s) => sp(SEM.q, "", schritt(s) + los("Weiter", semLinks)) + turm(s, W * 0.74, BODEN, 1.12) },
    karteEins((s, v, h) => bogen("karte", karteHtml(s, v), h)),
    { id: "prob", n: "Problem", html: (s) => sp(PROB.q, "", leer("prob")) + tafel(s, "prob", PROB.o) },
    { id: "probR", n: "Antwort", aus: (s) => !s.prob, html: (s) => sp(...PROB.r[s.prob || "vergessen"], los()), an: (e, B) => B.mia.talk(2, B.t + 1.9) },
    karteZwei((s, v, h) => bogen("karte2", karteHtml(s, v), h)),
    tourSeite("Tour", (s) => bogen("tour", tourInhalt(s) + cta(), "Dein Stapel kann noch mehr")),
    { id: "was", n: "Methode", html: (s) => sp(WAS.q, "", leer("was")) + tafel(s, "was", WAS.o) },
    { id: "wasR", n: "Antwort", aus: (s) => !s.was, html: (s) => sp(...WAS.r[s.was || "neu"], los()), an: (e, B) => B.mia.talk(2, B.t + 1.9) },
    { id: "bereit", n: "Bereit?", html: (s) => sp(`Bereit${nm(s)}?`, "", los("Tarife ansehen")) },
    planSeite((s, h) => bogen("plaene", plaene(s), h)),
    kontoSeite((s, h, f) => bogen("konto", f, h)),
    postSeite((h, p, karte, fuss) => sp(h, p, `${karte}<div class="pf" data-e=".4">${fuss}</div>`)),
    danachSeite((h, inhalt, link) => sp(h, "", `<div class="c erst" data-e=".2">${inhalt}<div class="umseh">${link}</div></div>`)),
    ladeSeite, heuteSeite("@@HEUTE_LEER_LAPTOP@@", "@@HEUTE_LAPTOP@@"),
  ],
};
