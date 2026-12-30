/* 1. Unterwegs: eine durchgehende Landschaft, Schritte und Boden laufen im selben Takt. */
const BODEN = 716;
const ZIEL = { hallo: 196, was: 78, wasR: 92, prob: 78, probR: 92, fach: 84, bereit: 150, post: 150, danach: 290 };
const SCHILD = ["#ffffff", "#f6c453", "#f2a590", "#ffffff", "#c4e7de"];
const schilder = (s, key, o) => gruppe(key, o, (v, l, i, a) => `<button class="schild" ${a} data-e="${0.12 + i * 0.16}" style="--f:${SCHILD[i]}"><span>${l}</span></button>`, s, "schilder");
const karteV1 = (s, v, h) => blatt(karteHtml(s, v), h);
const V = { punkte: true,
  seiten: [
    { id: "hallo", n: "Begrüßung", html: (s) => kopfText("Schön, dass du da bist!", "Ich begleite dich durch CoRe. Wie darf ich dich nennen?") + `<div class="nampos">${nameFeld(s)}</div>` + cta("Komm mit", LOGIN), an: (e, B) => { nameAn(e, B); B.mia?.talk(2.2, B.t); } },
    { id: "fach", n: "Was lernst du gerade?", html: (s) => kopfText(FACH.q) + fachWahl(s) + `<div class="cta" data-e=".5">${fachWeiter(s)}${fachLink}</div>`, klick: fachKlick },
    { id: "sem", n: "In welchem Semester bist du?", html: (s) => kopfText(SEM.q) + schritt(s) + turm(s, 292, 716, 0.72) + cta("Weiter", semLinks) },
    karteEins(karteV1),
    { id: "prob", n: "Was stört dich beim Lernen?", html: (s) => kopfText(PROB.q) + schilder(s, "prob", PROB.o) + ohneAntwort("prob") },
    { id: "probR", n: "Antwort auf dein Problem", aus: (s) => !s.prob, html: (s) => kopfText(...PROB.r[s.prob || "vergessen"]) + cta(), an: (e, B) => B.mia.talk(2, B.t + 1.6) },
    karteZwei(karteV1),
    tourSeite("Was dein Stapel noch kann", (s) => blatt(tourInhalt(s) + cta(), "Dein Stapel kann noch mehr")),
    { id: "was", n: "Womit hast du bisher gelernt?", html: (s) => kopfText(WAS.q) + schilder(s, "was", WAS.o) + ohneAntwort("was") },
    { id: "wasR", n: "Antwort auf deine Methode", aus: (s) => !s.was, html: (s) => kopfText(...WAS.r[s.was || "neu"]) + cta(), an: (e, B) => B.mia.talk(2, B.t + 1.6) },
    { id: "bereit", n: "Bereit?", html: (s) => kopfText(`Bereit${nm(s)}?`) + cta("Tarife ansehen"), an: (e, B) => B.mia.talk(1.4, B.t + 1.7) },
    planSeite((s, h) => blatt(plaene(s), h, "think")),
    kontoSeite((s, h, f) => blatt(f, h, "wave")),
    postSeite((h, p, karte, fuss) => `<div class="txt"><h2 data-e="0">${h}</h2><p data-e=".15">${p}</p>${karte}</div><div class="cta pf" data-e=".5">${fuss}</div>`),
    danachSeite((h, inhalt, link) => `<div class="txt"><h2 data-e="0">${h}</h2><div class="c erst" data-e=".2">${inhalt}<div class="umseh">${link}</div></div></div>`),
    ladeSeite, heuteSeite("@@HEUTE_LEER_HANDY@@", "@@HEUTE_HANDY@@"),
  ],
};
