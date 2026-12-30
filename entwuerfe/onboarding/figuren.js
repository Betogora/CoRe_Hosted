/* Zeichenbaukasten: Figuren aus Gelenkpunkten, dazu Karten, Pflanzen, Formen. Alles als SVG-Text. */
const INK = "#1b2d3b";
const P = (a) => a.map((p) => p.map((n) => Math.round(n * 10) / 10).join(" ")).join("L");
const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

/** Linienzug mit Dicke; mit `o` bekommt er eine Kontur. */
function limb(pts, w, color, o, cap = "round") {
  const d = `M${P(pts)}`;
  const line = (width, stroke) => `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${width}" stroke-linecap="${cap}" stroke-linejoin="round"/>`;
  return (o ? line(w + o * 2, INK) : "") + line(w, color);
}

/** Hosenbein: am Saum weiter als am Knie. */
function leg(hip, knee, foot, w, hem, color, o) {
  const side = (a, b, wa, wb) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1, nx = -dy / l, ny = dx / l;
    return `M${P([[a[0] + nx * wa / 2, a[1] + ny * wa / 2], [b[0] + nx * wb / 2, b[1] + ny * wb / 2], [b[0] - nx * wb / 2, b[1] - ny * wb / 2], [a[0] - nx * wa / 2, a[1] - ny * wa / 2]])}Z`;
  };
  const end = mix(knee, foot, 0.86);
  const body = (extra, fill) => `<g fill="${fill}" stroke="${fill}" stroke-width="${extra}" stroke-linejoin="round"><path d="${side(hip, knee, w, w * 0.84)}"/><path d="${side(knee, end, w * 0.84, hem)}"/><circle cx="${knee[0]}" cy="${knee[1]}" r="${w * 0.42}"/><circle cx="${hip[0]}" cy="${hip[1]}" r="${w * 0.5}"/></g>`;
  return (o ? body(o * 2, INK) : "") + body(0, color);
}

function shoe([x, y], d, rot, color, o, sole = "#fff") {
  return `<g transform="translate(${x} ${y}) rotate(${rot}) scale(${d} 1)"${o ? ` stroke="${INK}" stroke-width="${o}" stroke-linejoin="round"` : ""}><path d="M-12-15Q-14 2-11 7H33Q35-3 22-6Q11-9 9-17Q-2-12-12-15Z" fill="${color}"/><path d="M-12 5H34V10Q34 12 31 12H-10Q-12 12-12 10Z" fill="${sole}"/></g>`;
}

const HAIR = {
  bun: { back: (c) => `<circle cx="-15" cy="-36" r="14" fill="${c}"/>`, front: (c) => `<path d="M-26 6C-34-20-22-37 2-37C22-37 30-24 27-9C16-10 6-16 1-24C-3-12-12-6-17-5C-17 2-19 8-26 6Z" fill="${c}"/>` },
  bob: { back: (c) => `<path d="M-31 28C-42-14-30-41 2-41C28-41 33-20 29-4L20 26Z" fill="${c}"/>`, front: (c) => `<path d="M-31 30C-40-14-28-40 3-40C26-40 32-22 28-10C14-10 4-17-2-26C-5-12-12-8-14 0C-14 14-15 26-17 32Z" fill="${c}"/>` },
  curls: { back: (c) => `<g fill="${c}"><circle cx="-22" cy="-14" r="17"/><circle cx="-14" cy="-32" r="17"/><circle cx="6" cy="-38" r="17"/><circle cx="23" cy="-26" r="14"/><circle cx="-26" cy="6" r="13"/></g>`, front: (c) => `<g fill="${c}"><circle cx="-19" cy="-16" r="11"/><circle cx="-7" cy="-26" r="12"/><circle cx="9" cy="-27" r="11"/><circle cx="21" cy="-21" r="8"/></g>` },
  short: { back: () => "", front: (c) => `<path d="M-26 0C-32-18-24-37 0-39C20-42 34-32 30-14C22-20 8-17-6-20C-12-14-14-8-16 1Z" fill="${c}"/>` },
  long: { back: (c) => `<path d="M-28-6C-34-36 26-52 30-12C31 2 26 8 24 14C-4 30 2 60-10 92C-40 98-54 74-46 46C-40 26-30 18-28-6Z" fill="${c}"/>`, front: (c) => `<path d="M-27 10C-36-16-24-39 3-39C24-39 31-24 28-10C15-12 5-18 0-26C-5-13-13-8-16-2C-16 6-19 12-27 10Z" fill="${c}"/>` },
  cap: { back: () => "", front: (c, c2) => `<path d="M-26 2C-28-8-27-14-25-18L-12-14C-15-8-16-4-17 3Z" fill="${c}"/><path d="M-28-12C-30-34-14-43 3-42C21-41 30-30 29-15L47-12Q50-6 44-6C24-10-6-12-28-12Z" fill="${c2}"/>` },
};

function head([x, y], tilt, d, c, hair, o, mood = "smile") {
  const h = HAIR[hair];
  const s = o ? ` stroke="${INK}" stroke-width="${o}" stroke-linejoin="round"` : "";
  const mouth = { smile: `<path d="M7 12Q13 18 20 11"/>`, open: `<path d="M7 10Q14 24 21 10Z" fill="#fff"/>`, calm: `<path d="M9 13H18"/>` }[mood];
  const eyes = mood === "calm" ? `<path d="M2-1Q5 2 8-1M17-1Q20 2 23-1"/>` : `<circle cx="5" cy="-2" r="1.6" fill="${INK}"/><circle cx="19" cy="-2" r="1.6" fill="${INK}"/>`;
  return `<g transform="translate(${x} ${y}) rotate(${tilt}) scale(${d} 1)"><g${s}>${h.back(c.hair, c.cap)}</g><path d="M-23-8C-23-28 24-30 26-8C27 14 20 28 5 28C-12 28-23 14-23-8Z" fill="${c.skin}"${s}/><circle cx="-20" cy="3" r="6" fill="${c.skin}"/><circle cx="1" cy="8" r="4.5" fill="${c.blush}" opacity=".7"/><g${s}>${h.front(c.hair, c.cap)}</g><g fill="none" stroke="${INK}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12-1Q17 5 12 6"/>${eyes}${mouth}</g></g>`;
}

function torso(S, H, ws, wh, color, o) {
  const dx = H[0] - S[0], dy = H[1] - S[1], l = Math.hypot(dx, dy), ux = dx / l, uy = dy / l, nx = -uy, ny = ux;
  const at = (b, side, w, down = 0) => [b[0] + nx * side * w / 2 + ux * down, b[1] + ny * side * w / 2 + uy * down];
  const a = at(S, 1, ws * 0.5, -13), b = at(S, 1, ws, 2), c = at(H, 1, wh, 6), d = at(H, -1, wh, 6), e = at(S, -1, ws, 2), f = at(S, -1, ws * 0.5, -13);
  const q = (p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`;
  return `<path d="M${q(a)}Q${q(at(S, 1, ws * 0.92, -13))} ${q(b)}L${q(c)}L${q(d)}L${q(e)}Q${q(at(S, -1, ws * 0.92, -13))} ${q(f)}Z" fill="${color}"${o ? ` stroke="${INK}" stroke-width="${o}"` : ""} stroke-linejoin="round"/>`;
}

/** Posen: S Schulter, H Hüfte, K Kopf, vordere (a, l) und hintere (b, m) Gliedmaßen. */
const POSES = {
  walk: { K: [9, -376], S: [2, -322], H: [0, -205], l: [[8, -200], [56, -112], [44, -10]], m: [[-8, -200], [-10, -104], [-78, -40]], a: [[-20, -314], [-52, -248], [-8, -218]], b: [[24, -314], [58, -262], [72, -214]], fl: 0, fm: 48, tilt: 2 },
  hold: { K: [2, -373], S: [0, -320], H: [0, -205], l: [[14, -200], [22, -104], [26, -10]], m: [[-14, -200], [-20, -104], [-34, -10]], a: [[-30, -312], [-66, -356], [-54, -428]], b: [[30, -312], [66, -356], [56, -428]], fl: 0, fm: 0, tilt: -4 },
  sit: { K: [2, -282], S: [-10, -228], H: [-14, -112], l: [[-6, -108], [92, -122], [92, -10]], m: [[-6, -104], [84, -112], [128, -24]], a: [[-22, -218], [-14, -150], [56, -164]], b: [[12, -218], [36, -160], [66, -172]], fl: 0, fm: -18, tilt: 8 },
  floor: { K: [4, -204], S: [0, -150], H: [0, -34], l: [[16, -32], [96, -40], [6, -12]], m: [[-16, -32], [-96, -40], [-6, -12]], a: [[-30, -142], [-62, -82], [-16, -74]], b: [[30, -142], [62, -82], [22, -74]], fl: 180, fm: 0, tilt: 6 },
  jump: { K: [7, -384], S: [2, -330], H: [-4, -214], l: [[8, -210], [78, -168], [66, -66]], m: [[-14, -210], [-58, -132], [-128, -120]], a: [[-28, -322], [-84, -350], [-116, -408]], b: [[32, -322], [84, -340], [118, -396]], fl: -10, fm: 70, tilt: -6 },
  point: { K: [3, -374], S: [0, -320], H: [0, -205], l: [[14, -200], [18, -104], [18, -10]], m: [[-14, -200], [-28, -104], [-42, -10]], a: [[-28, -312], [-52, -246], [-16, -214]], b: [[28, -312], [78, -330], [120, -372]], fl: 0, fm: 0, tilt: -6 },
};

/** Farbsätze der Figuren. */
const LOOKS = {
  mia: { skin: "#f3b79b", blush: "#ee8f79", hair: "#1b2d3b", top: "#ef7d00", pants: "#003049", shoe: "#f6c453", cap: "#ef7d00" },
  jonas: { skin: "#a8694a", blush: "#c4604b", hair: "#2a1c1a", top: "#f6c453", pants: "#2c7da0", shoe: "#ffffff", cap: "#ef7d00" },
  lea: { skin: "#ffd2bd", blush: "#f59a86", hair: "#c0532b", top: "#2c7da0", pants: "#1b2d3b", shoe: "#ef7d00", cap: "#003049" },
  sam: { skin: "#7d4c35", blush: "#a8553f", hair: "#17131a", top: "#f2a590", pants: "#003049", shoe: "#c4e7de", cap: "#f6c453" },
};

/** @param o Kontur in px; `under`/`over` liegen hinter beziehungsweise vor der vorderen Hand. */
function fig({ pose, look, hair, x = 0, y = 0, s = 1, d = 1, o = 0, mood, inHand = "", behind = "", hem = 40, w = 42, colors = {} }) {
  const J = typeof pose === "string" ? POSES[pose] : pose, c = { ...LOOKS[look], ...colors };
  const neck = mix(J.S, J.K, 0.5);
  const arm = (pts, shade) => limb([mix(pts[1], pts[2], 0.8), pts[2]], 13, c.skin, o) + `<circle cx="${pts[2][0]}" cy="${pts[2][1]}" r="9.5" fill="${c.skin}"${o ? ` stroke="${INK}" stroke-width="${o}"` : ""}/>` + limb([pts[0], pts[1], mix(pts[1], pts[2], 0.78)], 25, shade || c.top, o);
  const oneLeg = (pts, rot, shade) => limb([mix(pts[1], pts[2], 0.7), pts[2]], 12, c.skin, o) + shoe(pts[2], rot === 180 ? -1 : 1, rot === 180 ? 0 : rot, c.shoe, o) + leg(pts[0], pts[1], pts[2], w, hem, shade || c.pants, o);
  const dark = (hex, k = 0.86) => "#" + [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * k).toString(16).padStart(2, "0")).join("");
  return `<g transform="translate(${x} ${y}) scale(${s * d} ${s})">${behind}${arm(J.b, dark(c.top))}${oneLeg(J.m, J.fm, dark(c.pants, 0.8))}${oneLeg(J.l, J.fl)}${limb([J.S, neck], 21, dark(c.skin, 0.92), o)}${torso(J.S, J.H, 78, 60, c.top, o)}${head(J.K, J.tilt, 1, c, hair, o, mood)}${inHand}${arm(J.a, dark(c.top, 0.95))}</g>`;
}

/** Karteikarte mit Linien; `lines` sind Breiten in Anteilen. */
function card({ x = 0, y = 0, w = 90, h = 62, r = 0, fill = "#fff", line = "#c1dae7", mark = "#ef7d00", o = 0, lines = [0.7, 0.5], q = "" }) {
  const rows = lines.map((l, i) => `<rect x="${w * 0.13}" y="${h * (0.3 + i * 0.24)}" width="${w * l}" height="${h * 0.1}" rx="${h * 0.05}" fill="${i ? line : mark}"/>`).join("");
  const sign = q ? `<text x="${w / 2}" y="${h * 0.74}" text-anchor="middle" font-family="Manrope,sans-serif" font-weight="800" font-size="${h * 0.66}" fill="${mark}">${q}</text>` : rows;
  return `<g transform="translate(${x} ${y}) rotate(${r})"><g transform="translate(${-w / 2} ${-h / 2})"><rect width="${w}" height="${h}" rx="${Math.min(w, h) * 0.13}" fill="${fill}"${o ? ` stroke="${INK}" stroke-width="${o}"` : ""}/>${sign}</g></g>`;
}

function plant({ x = 0, y = 0, s = 1, leaf = "#2c8a6e", leaf2 = "#74baa8", pot = "#ef7d00", o = 0 }) {
  const st = o ? ` stroke="${INK}" stroke-width="${o}" stroke-linejoin="round"` : "";
  const L = (r, h, c) => `<path transform="rotate(${r})" d="M0 0C-${h * 0.26}-${h * 0.35}-${h * 0.2}-${h * 0.8} 0-${h}C${h * 0.2}-${h * 0.8} ${h * 0.26}-${h * 0.35} 0 0Z" fill="${c}"${st}/>`;
  return `<g transform="translate(${x} ${y}) scale(${s})"><g transform="translate(0 -44)">${L(-46, 78, leaf2)}${L(44, 84, leaf2)}${L(-20, 112, leaf)}${L(20, 104, leaf)}${L(0, 128, leaf2)}</g><path d="M-30-48H30L23 0H-23Z" fill="${pot}"${st}/></g>`;
}

function books({ x = 0, y = 0, w = 150, colors = ["#2c7da0", "#f6c453", "#f2a590"], o = 0 }) {
  const st = o ? ` stroke="${INK}" stroke-width="${o}"` : "";
  return `<g transform="translate(${x} ${y})">${colors.map((c, i) => { const off = [0, 9, -7, 5][i % 4], h = 30; return `<g transform="translate(${off - w / 2} ${-h * (i + 1)})"><rect width="${w}" height="${h}" rx="5" fill="${c}"${st}/><rect x="${w - 34}" y="6" width="34" height="${h - 12}" fill="#fff"${st}/><rect x="16" y="0" width="7" height="${h}" fill="#000" opacity=".14"/></g>`; }).join("")}</g>`;
}

/** Geschlossene weiche Form aus Radien; gleiche Punktzahl lässt sich überblenden. */
function blob(cx, cy, radii, turn = 0) {
  const n = radii.length, pts = radii.map((r, i) => { const a = turn + (i / n) * Math.PI * 2; return [cx + Math.cos(a) * r, cy + Math.sin(a) * r]; });
  let d = "";
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n], k = (2 / 3) * Math.tan(Math.PI / (2 * n)) / Math.sin((2 * Math.PI) / n);
    const c1 = add(p1, [(p2[0] - p0[0]) * k, (p2[1] - p0[1]) * k]), c2 = add(p2, [-(p3[0] - p1[0]) * k, -(p3[1] - p1[1]) * k]);
    d += `${i ? "" : `M${p1.map((v) => v.toFixed(1)).join(" ")}`}C${[c1, c2, p2].map((p) => p.map((v) => v.toFixed(1)).join(" ")).join(" ")}`;
  }
  return `${d}Z`;
}
const lerp = (a, b, t) => a + (b - a) * t;
/** Wert zwischen den Stationen einer Liste, für Zahlen und Zahlenlisten. */
function along(list, p) {
  const i = Math.max(0, Math.min(list.length - 1, Math.floor(p))), j = Math.min(list.length - 1, i + 1), t = Math.max(0, Math.min(1, p - i));
  return Array.isArray(list[i]) ? list[i].map((v, k) => lerp(v, list[j][k], t)) : lerp(list[i], list[j], t);
}
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const colorAlong = (list, p) => `rgb(${along(list.map(rgb), p).map(Math.round).join(" ")})`;
const dots = (x, y, cols, rows, gap, color, r = 2.6) => `<g fill="${color}">${Array.from({ length: cols * rows }, (_, i) => `<circle cx="${x + (i % cols) * gap}" cy="${y + Math.floor(i / cols) * gap}" r="${r}"/>`).join("")}</g>`;
const spark = (x, y, s, color) => `<path transform="translate(${x} ${y}) scale(${s})" d="M0-12Q1.5-1.5 12 0Q1.5 1.5 0 12Q-1.5 1.5-12 0Q-1.5-1.5 0-12Z" fill="${color}"/>`;

