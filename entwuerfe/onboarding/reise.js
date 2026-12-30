/* „Unterwegs“ in ruhig: je Seite ein Farbton, eine große Scheibe, blasse Bäume. Jeder Übergang hat drei feste Abschnitte, damit nie zwei Dinge übereinander laufen:
   1. Die alte Seite räumt auf (Text weg, Schilder klappen ein, das Ding wandert in den Rucksack). 2. Die Figur geht. 3. Das Neue kommt an freie Stellen. */
{ const LAP = typeof wege === "function", K = LAP ? 0.84 : 0.56, WEITE = LAP ? 470 : 292, PFAHL = () => LAP ? W * PFOSTEN : 236, DX = () => LAP ? W * DINGX : 270, DK = LAP ? 1.32 : 0.74, ROLL = LAP ? 250 : 40;
  /** Unterkante jedes Dings und halbe Breite seines Schattens, beides in den Einheiten der Zeichnung. */
  const HOCH = { koffer: 100, handy: 104, toaster: 86, birne: 104, sieb: 66, wolle: 86, wecker: 116, platte: 74 }, SCHATTEN = { koffer: 118, handy: 74, toaster: 126, birne: 58, sieb: 66, wolle: 92, wecker: 74, platte: 134 };
  const SAND = ["#fdf6e6", "#f9ebcb", "#f8dc9c"], BLAU = ["#eef5f9", "#dae8f0", "#bfd9e6"], ROT = ["#fdf1ec", "#f8ded3", "#f5c3b3"], GRUEN = ["#edf7f3", "#d3eae1", "#b0dccd"];
  const TON = { hallo: SAND, was: SAND, wasR: BLAU, prob: BLAU, probR: ROT, fach: ROT, sem: GRUEN, karte: GRUEN, karte2: GRUEN, tour: BLAU, bereit: SAND, konto: SAND, plaene: BLAU, danach: SAND };
  const wahl = () => window.WAHL || { figur: 0, welt: 0 }, UM = () => UMGEBUNGEN[wahl().welt - 1], tonVon = (id) => UM() ? UM().ton[FAMILIE[id]] : TON[id];
  const RUND = { hallo: [196, 590, 150], was: [236, 340, 165], wasR: [276, 600, 135], prob: [236, 340, 165], probR: [276, 600, 135], fach: [292, 610, 120], sem: [292, 590, 140], karte: [306, 170, 92], karte2: [306, 170, 92], tour: [306, 170, 92], bereit: [150, 600, 140], konto: [306, 170, 92], plaene: [306, 170, 92], danach: [290, 610, 130] };
  const scheibe = (id) => !LAP ? RUND[id] : { hallo: [figX(id), 470, 280], was: [W * 0.73, 330, 270], wasR: [W * 0.74, 540, 250], prob: [W * 0.73, 330, 270], probR: [W * 0.74, 540, 250], fach: [figX(id), 520, 230], sem: [W * 0.74, 470, 270], bereit: [figX(id), 530, 200], danach: [figX(id), 500, 260] }[id] || [figX(id), 530, 190];
  const outCub = (v) => 1 - (1 - clamp(v)) ** 3, outQuint = (v) => 1 - (1 - clamp(v)) ** 5, back = (v) => v <= 0 ? 0 : outBack(clamp(v)), ab = (v, a, b) => clamp((v - a) / (b - a)), rest = (v, m) => ((v % m) + m) % m, r1 = (v) => Math.round(v * 10) / 10;
  /** Auf dem Handy deckt das Blatt den Boden zu: Die Figur geht vorher aus dem Bild und schaut danach über die Kante. */
  const weg = (id) => !LAP && (id === "tour" || id === "plaene" || id === "konto" || id === "karte" || id === "karte2");
  const blattSeite = (id) => LAP ? id in BLATT : weg(id), ort = (id) => LAP ? figX(id) : ZIEL[id] ?? 92;

  /** Weltposition je Seite. Der Fußweg zwischen zwei Seiten bleibt gleich lang; entfallene Seiten liegen dazwischen. */
  const welten = (S, s) => { const o = [0]; let j = 0; for (let i = 1; i < S.length; i++) { if (S[i].aus?.(s)) continue; const a = S[j].id, b = S[i].id; o[i] = o[j] + (LAP ? Math.max(40, WEITE - (ort(b) - ort(a))) : weg(a) && weg(b) ? 150 : weg(a) || weg(b) ? 90 : WEITE - (ort(b) - ort(a))); for (let k = j + 1; k < i; k++) o[k] = lerp(o[j], o[i], (k - j) / (i - j)); j = i; } for (let k = j + 1; k < S.length; k++) o[k] = o[j] + 90; return o; };
  /** Alles, was ein Übergang braucht: Laufrichtung, Start und Ziel der Figur, wann sie losgeht und ankommt, ab wann Neues kommt. */
  const gangart = (B) => { const S = B.V.seiten, a = S[B.a].id, b = S[B.b].id, ri = Math.sign(B.b - B.a) || 1, nie = weg(a) && weg(b), xa = weg(a) ? (ri > 0 ? -90 : W + 90) : ort(a), xb = weg(b) ? (ri > 0 ? W + 90 : -90) : ort(b);
    const von = weg(a) ? 0.2 : LAP && blattSeite(a) ? 0.16 : 0, bis = weg(b) ? 0.74 : LAP && blattSeite(b) && xa > blattLinks(b) ? 0.84 : 1, wa = B.welt[B.a], wb = B.welt[B.b], D = Math.abs(wb + xb - wa - xa);
    let neu = blattSeite(b) ? (nie ? 0.42 : LAP ? 0.56 : 0.68) : 0.52; if (LAP && blattSeite(b) && !blattSeite(a)) while (neu < 0.8 && lerp(xa, xb, ab(neu, von, bis)) + 110 > blattLinks(b)) neu += 0.02; if (LAP && !blattSeite(b)) { const kante = 620; for (let q = 0.52; q <= 0.8; q += 0.02) if (lerp(xa, xb, q) - 80 < kante) neu = q + 0.02; }
    return { a, b, ri, nie, xa, xb, von, bis, wa, wb, D, neu }; };
  const xBei = (g, q) => lerp(g.xa, g.xb, ab(q, g.von, g.bis)), wBei = (g, q) => lerp(g.wa, g.wb, q);
  V.kurve = (t) => { const a = 0.17; return t < a ? t * t / (2 * a * (1 - a)) : t > 1 - a ? 1 - (1 - t) ** 2 / (2 * a * (1 - a)) : (t - a / 2) / (1 - a); };
  V.dauerVon = (B) => { const g = gangart(B); return g.nie ? 1300 : clamp(g.D / K / 285 / (B.mia?.p ? 0.55 + 0.45 * B.mia.k * B.mia.m : 1) / (g.bis - g.von) * 1000 + 250, 1500, 3000); };
  V.weg = (B) => { B.g = gangart(B); };

  const BAEUME = [[0.12, 0], [0.45, 0.16], [0.79, 0.32]], BAUM = `<path d="M0 0V-96" stroke="var(--c)" stroke-width="7" stroke-linecap="round"/><ellipse cy="-112" rx="42" ry="50" fill="var(--c)"/>`;

  /** Bäume ducken sich dort weg, wo auf der Seite Text steht. */
  const imText = (id, x) => LAP && ({ hallo: x < 560, was: x < 420, wasR: x < 560, prob: x < 420, probR: x < 560, fach: x < 760, sem: x < 620, bereit: x < 620, danach: x < 620 }[id] ?? false);

  V.szene = (B) => {
    B.host.classList.toggle("linie", !!wahl().linie);
    const o = B.oben || 0, y0 = LAP ? 606 : 624, L = LAP ? 620 : 380, wl = 420, welle = (y, a, l) => { let d = `M${-2 * l} 1000V${y}`, i = 0; for (let x = -2 * l; x < W + 2 * l; x += l) d += `Q${x + l / 2} ${y + (i++ % 2 ? a : -a)} ${x + l} ${y}`; return d + "V1000Z"; };
    B.sz.setAttribute("viewBox", `0 ${-o} ${W} ${H + o}`); B.PB = Math.max(LAP ? 2280 : 1260, W + 320);
    B.sz.innerHTML = `<rect y="${-o}" width="${W}" height="${H + o}" data-sky/><g data-baeume opacity="${UM() ? 0 : ".42"}">${BAEUME.map(() => `<g>${BAUM}</g>`).join("")}</g><circle data-scheibe fill="var(--c)"/>${UM() ? `<g data-welt>${ebenenSvg(UM(), { W, y: y0, g: BODEN, f: 0.68 })}</g>` : ""}<path ${UM() ? 'display="none"' : ""} data-huegel d="${welle(y0, LAP ? 26 : 16, L)}" fill="var(--b)"/><path data-boden d="${welle(BODEN - 2, LAP ? 5 : 4, wl)}" fill="${UM() ? "var(--d)" : "#fff"}"/><g data-pfahl>${["was", "prob"].map(() => `<g><ellipse cy="2" rx="${LAP ? 34 : 26}" ry="${LAP ? 6 : 4}" fill="#001a2a" opacity=".16"/><path d="M0 2V${LAP ? -560 : -526}" stroke="#8a4a12" stroke-width="${LAP ? 18 : 14}"/></g>`).join("")}</g>`; B.ebenen = ebenenListe(B.sz);
    const q = (x) => B.sz.querySelector(x); B.t_ = { sky: q("[data-sky]"), rund: q("[data-scheibe]"), baeume: [...q("[data-baeume]").children], huegel: q("[data-huegel]"), pfahl: [...q("[data-pfahl]").children], boden: q("[data-boden]"), L, wl, y0 };
    B.vorn?.remove(); B.vorn = document.createElementNS(NS, "svg"); B.vorn.setAttribute("class", "vorn"); B.vorn.setAttribute("aria-hidden", "true"); B.vorn.setAttribute("viewBox", `0 ${-o} ${W} ${H + o}`); B.host.querySelector(".seiten").before(B.vorn);
    B.mia = machFigur(wahl().figur); B.dg = svgEl(""); B.vorn.append(B.mia.el, B.dg);
    B.gesicht = 1; B.bein = 0; B.dk = null; B.welt = null; V.neu(B);
  };
  V.neu = (B) => {
    const S = B.V.seiten, s = B.s, alt = B.welt?.[B.i]; B.welt = welten(S, s); if (alt != null) { const v = alt - B.welt[B.i]; B.welt = B.welt.map((x) => x + v); } if (B.a !== B.b) V.weg(B);
    const key = [s.was, s.prob].join(); if (key === B.dk) return; B.dk = key; B.dg.innerHTML = "";
    B.dinge = [["was", "wasR", WAS.ding], ["prob", "probR", PROB.ding]].map(([k, id, map]) => { const d = new Ding(map[s[k] || Object.keys(map)[0]]), w = svgEl(`<ellipse cy="${HOCH[map[s[k] || Object.keys(map)[0]]]}" rx="${SCHATTEN[map[s[k] || Object.keys(map)[0]]]}" ry="${r1(7 * K / DK)}" fill="#001a2a" opacity=".16"/>`); d.schatten = w.firstElementChild; w.append(d.el); B.dg.append(w); d.w = w; d.k = k; d.i = S.findIndex((x) => x.id === id); return d; });
  };

  /** Zustand einer Seite im Übergang: raus läuft früh von 0 nach 1, rein spät. */
  const raus = (B, bis = 0.2) => ab(B.q, 0, bis), rein = (B, von = B.g.neu, bis = 0.97) => ab(B.q, von, bis);
  V.setzen = (B, c, e, k, art) => {
    const st = e.style, f = (t, o = "", u = "") => { st.transform = t; st.opacity = o; st.transformOrigin = u; }; if (!art) { if (st.transform || st.opacity) f(""); return; }
    const g = B.g, id = c.P.id, cl = e.classList, neu = art > 0, i = B.V.seiten.indexOf(c.P), wx = B.welt[i] - wBei(g, B.q);
    if (cl.contains("schild")) { const n = [...e.parentElement.children].indexOf(e), v = neu ? back(ab(B.q, (g.ri > 0 ? 0.4 : 0.76) + n * 0.045, (g.ri > 0 ? 0.6 : 0.9) + n * 0.035)) : 1 - ab(B.q, n * 0.012, 0.09 + n * 0.012) ** 2, x = wx + (neu && g.ri > 0 ? ROLL * (1 - B.q) : 0); return f(`translateX(${r1(x)}px) scaleX(${Math.max(0, v).toFixed(3)})`, v < 0.02 ? 0 : "", `${r1(PFAHL() - e.offsetLeft)}px 50%`); }
    if (cl.contains("turmv")) { const v = neu ? (g.ri > 0 ? 1 : back(ab(B.q, 0.74, 0.96))) : 1 - ab(B.q, 0, 0.15) ** 2; return f(`translateX(${r1(wx + (neu && g.ri > 0 ? ROLL * (1 - B.q) : 0))}px) scale(${Math.max(0.001, v).toFixed(3)})`, v < 0.03 ? 0 : "", LAP ? `${r1(W * 0.74)}px ${BODEN}px` : "292px 716px"); }
    if (cl.contains("guck")) return f(`translateY(${r1(neu ? 150 * (1 - back(ab(B.q, 0.86, 1))) : 170 * ab(B.q, 0, 0.13) ** 2)}px)`, (neu ? B.q < 0.86 : B.q > 0.13) ? 0 : "");
    if (cl.contains("blatt")) { const v = neu ? 1 - outQuint(rein(B, g.neu, 1)) : ab(B.q, LAP ? 0 : 0.05, 0.27) ** 2; return f(`translateY(${r1(v * (cl.contains("blatt") ? (LAP ? 740 : 690) : 870))}px)`); }
    if (e.closest(".blatt")) { const v = neu ? outCub(ab(B.q, g.neu + 0.1 + k * 0.12, 1)) : 1; return f(`translateY(${r1(26 * (1 - v))}px)`, v.toFixed(2)); }
    if (cl.contains("pille")) { const n = [...e.parentElement.children].indexOf(e), v = neu ? ab(B.q, g.neu + 0.03 + n * 0.022, g.neu + 0.24 + n * 0.022) : 1 - ab(B.q, 0, 0.13); return f(`scale(${(0.6 + 0.4 * (neu ? back(v) : v)).toFixed(3)})`, clamp(v * 2).toFixed(2)); }
    const kk = clamp(k, 0, 0.7) / 0.7; if (!neu) { const v = clamp(raus(B, 0.19) * 1.25 - kk * 0.25); return f(`translateX(${r1(-g.ri * v * v * (LAP ? 130 : 150))}px)`, (1 - sanft(v)).toFixed(2)); }
    const v = ab(B.q, g.neu + kk * 0.14, Math.min(1, g.neu + 0.32 + kk * 0.14)); f(`translateX(${r1(g.ri * (1 - outQuint(v)) * (LAP ? 90 : 170))}px)`, clamp(v * 2.6).toFixed(2));
  };

  V.bild = (B, dt) => {
    const S = B.V.seiten, t = B.t, unterwegs = B.a !== B.b, q = unterwegs ? B.q : 1; if (unterwegs ? !B.g || B.g.a !== S[B.a].id || B.g.b !== S[B.b].id : true) V.weg(B); const g = B.g, T = B.t_, w = wBei(g, q), qe = ease(q), hell = unterwegs ? s_(q * Math.PI) * 0.55 : 0;
    const ton = (k) => { const A = tonVon(g.a), Z = tonVon(g.b), m = [rgb(A[k]), rgb(Z[k])]; return `rgb(${[0, 1, 2].map((i) => { const v = lerp(m[0][i], m[1][i], qe); return Math.round(A === Z || UM() ? v : lerp(v, 253, hell)); }).join(" ")})`; };
    T.sky.setAttribute("fill", ton(0)); if (UM()) { ebenenZug(B.ebenen, w, RUHIG ? 0 : t); [["--a", 0], ["--d", 3], ["--e", 4]].forEach(([n, k]) => B.sz.style.setProperty(n, ton(k))); } B.sz.style.setProperty("--b", ton(1)); B.sz.style.setProperty("--c", ton(2)); B.host.style.setProperty("--ton", ton(2));
    const sa = scheibe(g.a), sb = scheibe(g.b); ["cx", "cy", "r"].forEach((n, i) => T.rund.setAttribute(n, r1(lerp(sa[i], sb[i], qe))));
    T.huegel.setAttribute("transform", `translate(${r1(-rest(w * 0.55, 2 * T.L))} 0)`); T.boden.setAttribute("transform", `translate(${r1(-rest(w, 2 * T.wl))} 0)`);
    BAEUME.forEach(([f, s], i) => { const lage = (z) => rest(f * B.PB - z * 0.55, B.PB) - (LAP ? 160 : 90), da = lerp(imText(g.a, lage(g.wa)) ? 0 : 1, imText(g.b, lage(g.wb)) ? 0 : 1, qe); T.baeume[i].setAttribute("transform", `translate(${r1(lage(w))} ${T.y0 + 4}) scale(${(((LAP ? 1 : 0.72) + s) * Math.max(0.001, da)).toFixed(3)})`); });

    /* Figur */
    const x = g.nie ? -300 : xBei(g, q), id = S[B.i].id, X = Math.abs(w + x - g.wa - g.xa), lauf = unterwegs && !g.nie && X > 0.01 && X < g.D - 0.01, gp = unterwegs && !g.nie ? gait(X / K / B.mia.m / B.mia.k, g.D / K / B.mia.m / B.mia.k) : null, seit = t - (B.cache.get(B.i)?.seit ?? 0); B.bein = clamp(B.bein + (unterwegs ? dt * 9 : -dt * 7));
    const ziel = unterwegs && q > 0.02 ? g.ri : unterwegs ? B.gesicht : 1; B.gesicht = clamp(B.gesicht + clamp(ziel - B.gesicht, -dt * 11, dt * 11), -1, 1); const gs = Math.abs(B.gesicht) < 0.12 ? (ziel || 1) * 0.12 : B.gesicht;
    let akt = "stand"; if (!unterwegs) { if (B.angekommen !== B.i) { B.angekommen = B.i; B.anT = t; } const da = t - B.anT; akt = { hallo: da < 3.4 ? "wave" : "stand", was: "think", wasR: da < 3 ? "point" : "stand", prob: "think", probR: da < 3 ? "point" : "stand", fach: "think", sem: da < 3 ? "point" : "stand", karte: "think", karte2: "think", tour: da < 2.6 ? "point" : "stand", bereit: da < 2.2 ? "wave" : "stand", konto: da < 2.2 ? "wave" : "stand", plaene: "think", danach: da < 2.4 ? "cheer" : da < 5 ? "wave" : "stand" }[id]; } else B.angekommen = -1;
    B.mia.do(akt); B.letzterGang = gp || B.letzterGang; B.mia.frame(t, dt, { x, y: BODEN + 2, s: K, d: gs, gang: gp || (B.bein > 0 ? { ...STAND, ...B.letzterGang, w: 0, xF: 16, xB: -18, yF: 0, yB: 0, rF: 0, rB: 0, hF: 9, hB: -9, hy: -210 } : null), bein: B.bein });

    /* Wegweiser: wachsen aus dem Boden oder kommen mit der Landschaft */
    ["was", "prob"].forEach((n, k) => { const e = T.pfahl[k], i = S.findIndex((z) => z.id === n), an = unterwegs && i === B.b ? 1 : i === B.a || (!unterwegs && i === B.b) ? -1 : 0; let v = 0, px = 0; if (an && !(B.leer && an < 0)) { px = PFAHL() + B.welt[i] - w; if (!unterwegs) v = 1; else if (an > 0) { v = g.ri > 0 ? 1 : outCub(ab(q, 0.7, 0.88)); if (g.ri > 0) px += ROLL * (1 - q); } else v = 1 - ab(q, 0.09, 0.27) ** 2; } e.setAttribute("transform", `translate(${r1(px)} ${BODEN + 4}) scale(1 ${Math.max(0.001, v).toFixed(3)})`); e.setAttribute("opacity", v < 0.02 ? 0 : 1); });

    /* Das Ding zur Antwort: rollt herein, auf dem Weg nach vorn springt es klein in den Rucksack */
    B.dinge.forEach((d, n) => { const i = d.i, rolle = unterwegs ? (i === B.b ? 1 : i === B.a && !B.leer ? -1 : 0) : i === B.b ? 2 : 0; let sicht = B.s[d.k] && rolle, X0 = DX() + B.welt[i] - w, Y0 = BODEN + 2 - HOCH[d.name] * DK, s = 1, dreh = 0; d.pack ??= 0;
      if (rolle === 1) { if (g.ri > 0) X0 += ROLL * (1 - q); else s = back(ab(q, 0.76, 0.97)); }
      if (rolle === -1) { if (g.ri > 0) { const u = ab(q, 0.05, 0.29), zx = x - 58 * K * B.gesicht, zy = BODEN - 300 * K, e = sanft(u); const vor = d.pack; d.pack = u; X0 = lerp(X0, zx, e); Y0 = lerp(Y0, zy, e) - s_(e * Math.PI) * (LAP ? 250 : 150); s = lerp(1, 0.1, 1 - (1 - e) ** 2); dreh = -e * 50; if (vor < 1 && u >= 1) { B.mia.bagLag.v += 260; B.plopp = t; } if (u >= 1) sicht = 0; } else s = 1 - ab(q, 0, 0.2) ** 2; } else d.pack = 0;
      d.schatten.style.display = d.pack > 0.02 ? "none" : ""; if (s < 0.02) sicht = 0; d.w.style.display = sicht ? "" : "none"; if (!sicht) return; const mitte = rolle === -1 && g.ri > 0 ? 0 : HOCH[d.name] * DK * (1 - s); d.w.setAttribute("transform", `translate(${r1(X0)} ${r1(Y0 + mitte)}) rotate(${r1(dreh)}) scale(${(DK * s).toFixed(3)})`); d.to = rolle === 1 ? (q > 0.9 ? 1 : 0) : 1; if (rolle === 1 && q < 0.3) d.a = 0; d.frame(t, dt, B.look); });

  };
  /** Tauscht Figur, Umgebung und Form der Links aus, ohne die Seite zu verlassen. */
  window.waehle = (figur, welt, linie) => { window.WAHL = { figur, welt, linie }; const B = window.B; B.ruhe(); B.drop(0); V.szene(B); B.settle(); };
  Object.assign(V, { id: 8, name: "Unterwegs, ruhig", lead: "Die schlichte Reise mit neuen Übergängen: Erst räumt die alte Seite auf, dann geht die Figur weiter, dann erscheint das Neue.", fakten: [["Look", "Ein heller Farbton je Seite, kräftig sind nur Figur und Antwort"], ["Übergänge", "Eins nach dem anderen, Text und Figur kreuzen sich nicht"], ["Gehen", "Ruhige Schritte, am Ende stehen die Füße nebeneinander"]] }); }

