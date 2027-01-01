/* Bewegte Figur: feste Knochenlängen, Füße über Zielpunkte gerechnet, Posen werden überblendet. Baut auf figuren.js auf. */
const NS = "http://www.w3.org/2000/svg", R2D = 180 / Math.PI;
const svgEl = (html) => { const g = document.createElementNS(NS, "g"); g.innerHTML = html; return g; };
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const ease = (t) => t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
const outBack = (t) => 1 + 2.4 * (t - 1) ** 3 + 1.4 * (t - 1) ** 2;
const shade = (hex, k) => "#" + [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * k).toString(16).padStart(2, "0")).join("");
HAIR.pony = { back: (c) => `<g data-n="pony"><path d="M-16-26C-34-34-52-20-54 4C-55 26-46 42-52 60C-34 52-28 30-30 12C-31-2-24-8-14-12Z" fill="${c}"/></g>`, front: HAIR.bun.front };

const THIGH = 100, SHIN = 97, UP = 72, FORE = 60, TORSO = 116;
const STAND = { up: 0, hx: 0, hy: -210, lean: 1, head: 0, sF: -12, eF: 18, sB: 10, eB: 18, xF: 16, yF: 0, rF: 0, xB: -18, yB: 0, rB: 0, sq: 1, lx: 0, ly: 0, hF: 9, hB: -9 };
const s_ = Math.sin;
/** Posen als Funktionen der Zeit; Winkel nach vorn positiv, 0 hängt gerade nach unten. */
const ACT = {
  stand: (t) => ({ hy: -210 + s_(t * 1.9) * 1.6, head: s_(t * 0.8) * 2.5, sF: -12 + s_(t * 1.9) * 2, eF: 20, sB: 12 - s_(t * 1.9) * 2, lx: s_(t * 0.5) > 0.6 ? 2 : 0 }),
  wave: (t) => ({ hy: -210 + s_(t * 2.4) * 1.6, lean: -3, head: -6 + s_(t * 2) * 3, sF: -14, eF: 22, sB: 138 + s_(t * 7) * 4, eB: 34 + s_(t * 7) * 26 }),
  think: (t) => ({ hy: -210 + s_(t * 1.6) * 1.5, lean: -3, head: -8 + s_(t * 1.1) * 4, sF: 22, eF: 128 + s_(t * 1.1) * 4, sB: 20, eB: 72, lx: 3, ly: -3 }),
  point: (t) => ({ hy: -210 + s_(t * 1.9) * 1.6, lean: 3, head: -4, sF: -24, eF: 60, sB: 104 + s_(t * 2.6) * 4, eB: 6, lx: 3 }),
  read: (t) => ({ hy: -210 + s_(t * 1.6) * 1.5, lean: 3, head: 13 + s_(t * 0.9) * 2, sF: 14, eF: 84, sB: 30, eB: 62, lx: 1, ly: 3 }),
  lift: (t) => ({ hy: -210 + s_(t * 2.2) * 2, lean: -2, head: -6, sF: -164 + s_(t * 2.2) * 2, eF: -10, sB: 164 - s_(t * 2.2) * 2, eB: 10 }),
  cheer: (t) => { const c = (t * 1.25) % 1, air = clamp((c - 0.22) / 0.56), h = c > 0.22 && c < 0.78 ? 4 * air * (1 - air) : 0, low = c <= 0.22 ? s_(c / 0.22 * Math.PI) : c >= 0.78 ? s_((c - 0.78) / 0.22 * Math.PI) : 0;
    return { up: h * 62, hy: -210 + low * 26, lean: low * 7 - h * 4, sF: -120 - h * 40 + low * 50, eF: -14, sB: 120 + h * 40 - low * 50, eB: 14, xF: 16 + h * 26, yF: -h * 26, rF: h * 22, xB: -18 - h * 30, yB: -h * 40, rB: h * 50, sq: 1 - low * 0.03, head: -h * 7 }; },
  leap: (t) => ({ lean: 10, head: -6, sF: -118 + s_(t * 6) * 5, eF: -18, sB: 126 + s_(t * 6) * 5, eB: 12, hy: -210, xF: 66, yF: -58, rF: -14, xB: -96, yB: -74, rB: 66 }),
  crouch: () => ({ hy: -160, lean: 18, head: 6, sF: -62, eF: 20, sB: -30, eB: 24 }),
  sit: (t) => ({ hx: -8, hy: -112, lean: 5 + s_(t * 1.6), head: 4 + s_(t * 0.9) * 3, sF: 10, eF: 74, sB: 26, eB: 52, xF: 88, yF: s_(t * 2.1) * 2, rF: 0, xB: 112, yB: -8 - Math.max(0, s_(t * 2.6)) * 9, rB: -8 }),
  swing: (t) => ({ hx: -8, hy: -112, lean: -6, head: -4 + s_(t * 1.2) * 4, sF: -34, eF: 12, sB: 128 + s_(t * 7) * 4, eB: 36 + s_(t * 7) * 24, xF: 58 + s_(t * 2.4) * 26, yF: 18, rF: s_(t * 2.4) * -16, xB: 58 - s_(t * 2.4) * 26, yB: 16, rB: s_(t * 2.4) * 16 }),
};
/** Gang aus gesetzten Schritten: X ist der gelaufene Weg, D der ganze. Jeder Fuß steht fest, bis er abhebt; am Anfang und am Ende stehen beide Füße nebeneinander. */
const sanft = (v) => { v = clamp(v); return v * v * (3 - 2 * v); }, BEIN = ["hy", "up", "xF", "yF", "rF", "xB", "yB", "rB", "sq", "hF", "hB"];
function gait(X, D) {
  const N = Math.max(3, Math.round(D / 152 + 1.5)), s = D / (N - 1.5), T = (k) => k <= 0 ? 0 : k === 1 ? 0.3 * s : k === N ? D - 0.04 * s : (k - 1) * s;
  const ab = (rel) => sanft((-rel - 0.2 * s) / (0.4 * s)) * 32;
  const foot = (erst, ruhe) => { let k = erst - 2; while (k + 2 <= N && T(k + 2) <= X) k += 2; const ort = (j) => j < 1 ? ruhe : j >= N - 1 ? D + ruhe : (j - 0.5) * s, n = k + 2, S = n <= 1 ? 0 : T(n - 1) + 0.16 * (T(n) - T(n - 1)), P0 = ort(k); let x, r, y = 0;
    if (n <= N && X > S) { const u = clamp((X - S) / (T(n) - S)), ende = n >= N - 1; x = lerp(P0, ort(n), sanft(u)) - X; r = lerp(ab(P0 - S), ende ? 0 : -14, sanft(u)) + 16 * s_(Math.PI * u) * (1 - u); y = -(ende ? 17 : 24) * s_(Math.PI * u ** (n === 1 ? 1 : 0.85)); }
    else { x = P0 - X; r = k >= 1 && k < N - 1 && x > 0 ? -14 * (1 - sanft((X - T(k)) / (0.14 * s))) : n <= N ? ab(x) : 0; }
    return { x, r, y: y - Math.max(0, s_(r / R2D)) * 24 }; };
  const F = foot(2, 16), B = foot(1, -18); let j = 1; while (j < N && T(j) <= X) j++;
  const phi = clamp((X - T(j - 1)) / (T(j) - T(j - 1))), env = clamp(X / T(1)) * clamp((D - X) / (0.36 * s)), a = clamp((F.x - B.x) / s, -1.1, 1.1), tief = Math.cos(phi * Math.PI) ** 2;
  return { w: sanft(env), up: 0, hx: 0, hy: -(210 - env * (1.5 + 11 * s / 152 * tief)), lean: 3.5 + tief * 0.8, head: -1.5 - tief, sF: -a * 25 - 2, eF: 20 + Math.max(0, -a) * 24, sB: a * 25 + 3, eB: 20 + Math.max(0, a) * 24,
    xF: F.x, yF: F.y, rF: F.r, xB: B.x, yB: B.y, rB: B.r, sq: 1, lx: 1, ly: 0, hF: lerp(9, F.x * 0.1, env), hB: lerp(-9, B.x * 0.1, env) };
}
function bones(hx, hy, tx, ty) {
  const dx = tx - hx, dy = ty - hy, d = clamp(Math.hypot(dx, dy), 30, THIGH + SHIN - 0.5), base = Math.atan2(dx, dy);
  const k = Math.acos(clamp((THIGH * THIGH + d * d - SHIN * SHIN) / (2 * THIGH * d), -1, 1)), a = base + k;
  const kx = hx + Math.sin(a) * THIGH, ky = hy + Math.cos(a) * THIGH, ex = hx + Math.sin(base) * d, ey = hy + Math.cos(base) * d;
  return [a * R2D, Math.atan2(ex - kx, ey - ky) * R2D];
}

class Figur {
  constructor({ look = "mia", hair = "pony", colors = {}, bag = "#f6c453", prop = "" } = {}) {
    const c = this.c = { ...LOOKS[look], ...colors }, f = (n) => n.toFixed(1);
    const arm = (n, col) => `<g data-n="${n}">${limb([[0, 0], [0, UP]], 25, col)}<g data-n="${n}2">${limb([[0, FORE * 0.6], [0, FORE]], 13, c.skin)}<circle cy="${FORE + 2}" r="9.5" fill="${c.skin}"/>${limb([[0, 0], [0, FORE * 0.68]], 24, col)}</g></g>`;
    const taper = (l, a, b, col) => `<path d="M${-a / 2} 0L${-b / 2} ${l}H${b / 2}L${a / 2} 0Z" fill="${col}"/>`;
    const legs = (n, col) => `<g data-n="${n}"><g data-n="${n}2">${limb([[0, SHIN * 0.7], [0, SHIN]], 12, c.skin)}<g data-n="${n}3" transform="translate(0 ${SHIN})">${shoe([0, 0], 1, 0, c.shoe)}</g>${taper(SHIN * 0.86, 35, 40, col)}</g><circle r="21" fill="${col}"/>${taper(THIGH, 42, 35, col)}<circle cy="${THIGH}" r="17.6" fill="${col}"/></g>`;
    const rucksack = bag ? `<g data-n="bag" transform="translate(-34 -98)"><g data-n="bagcards">${card({ x: -26, y: -8, w: 46, h: 32, r: -12 })}${card({ x: -10, y: -12, w: 44, h: 32, r: 9, mark: "#2c7da0" })}</g><rect x="-52" y="-8" width="58" height="92" rx="20" fill="${bag}"/><path d="M-52 12Q-24 26 6 12V4Q6-8-14-8H-32Q-52-8-52 10Z" fill="${shade(bag, 0.88)}"/><rect x="-56" y="38" width="28" height="34" rx="9" fill="${shade(bag, 0.88)}"/></g>` : "";
    const strap = bag ? `<path d="M-22 ${-TORSO - 6}C2 ${-TORSO + 8} 6 -70 -20 -34" fill="none" stroke="${shade(bag, 0.88)}" stroke-width="9" stroke-linecap="round"/>` : "";
    const h = head([0, 0], 0, 1, c, hair, 0, "smile").replace(/<g fill="none" stroke="#1b2d3b" stroke-width="2\.2"[\s\S]*$/, "") +
      `<g fill="none" stroke="${INK}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12-1Q17 5 12 6"/><g data-n="eyes"><ellipse cx="5" cy="-2" rx="2.6" ry="3" fill="${INK}" stroke="none"/><ellipse cx="19" cy="-2" rx="2.6" ry="3" fill="${INK}" stroke="none"/></g><path d="M0-10Q4-13 8-11M17-11Q21-13 24-10" stroke-width="2"/><path data-n="mouth" d="M7 12Q13 18 20 11"/></g></g>`;
    this.el = svgEl(`<ellipse data-n="shadow" rx="62" ry="7" fill="#001a2a" opacity=".16"/><g data-n="body">${arm("aB", shade(c.top, 0.86))}${legs("lB", shade(c.pants, 0.8))}${legs("lF", c.pants)}<g data-n="trunk">${rucksack}${limb([[0, -TORSO], [4, -TORSO - 26]], 21, shade(c.skin, 0.92))}${torso([0, -TORSO], [0, 0], 78, 60, c.top)}${strap}<g data-n="head">${h}</g></g><g data-n="prop">${prop}</g>${arm("aF", shade(c.top, 0.95))}</g>`);
    this.n = {}; this.el.querySelectorAll("[data-n]").forEach((e) => { this.n[e.dataset.n] = e; });
    this.act = "stand"; this.t0 = 0; this.from = null; this.out = { ...STAND }; this.lag = { v: 0, x: 0 }; this.bagLag = { v: 0, x: 0 }; this.mood = "smile"; this.talkUntil = 0; this.seed = Math.random() * 3;
  }
  do(name, dur = 0.42) { if (name === this.act) return; this.from = { ...this.out }; this.fromT = -1; this.dur = dur; this.act = name; this.t0 = -1; }
  talk(sec, t) { this.talkUntil = t + sec; }
  /** @param o x,y Bodenpunkt, s Größe, d Richtung, dist Wegstrecke in Figureneinheiten, walk 0..1, slope Steigung */
  frame(t, dt, { x = 0, y = 0, s = 1, d = 1, gang = null, bein = 0, spin = 0 } = {}) {
    if (this.t0 < 0) { this.t0 = t; this.fromT = t; }
    let o = { ...STAND, ...ACT[this.act](t - this.t0) };
    if (this.from) { const k = ease(clamp((t - this.fromT) / this.dur)); for (const q in o) o[q] = lerp(this.from[q], o[q], k); if (k >= 1) this.from = null; }
    const walk = gang ? gang.w : 0; if (gang) for (const q in o) o[q] = lerp(o[q], gang[q], BEIN.includes(q) ? bein : walk);
    const prev = this.out; this.out = o; const N = this.n, T = (n, v) => N[n] && N[n].setAttribute("transform", v), r1 = (v) => Math.round(v * 10) / 10;
    const step = Math.min(dt, 0.04), vy = step ? ((o.hy - o.up) - (prev.hy - prev.up)) / step : 0, pull = clamp(-vy * 0.05 - walk * 7 + o.head * -0.6 + (o.lean - prev.lean) * 2, -26, 30);
    const spr = (l, target, k, damp) => { l.v += ((target - l.x) * k - l.v * damp) * step; l.x += l.v * step; return l.x; };
    const pony = spr(this.lag, pull, 90, 9), bag = spr(this.bagLag, clamp(vy * 0.035, -9, 9), 160, 12);
    this.el.setAttribute("transform", `translate(${r1(x)} ${r1(y)}) scale(${s * d} ${s})`);
    T("body", `translate(0 ${r1(-o.up)}) rotate(${r1(spin)} 0 -190) scale(${r1((2 - o.sq) * 100) / 100} ${o.sq})`);
    N.shadow.setAttribute("rx", r1(64 * (1 - clamp(o.up / 160) * 0.6))); N.shadow.setAttribute("opacity", r1(0.17 * (1 - clamp(o.up / 200)) * 100) / 100);
    const l = o.lean / R2D, sx = o.hx + Math.sin(l) * TORSO, sy = o.hy - Math.cos(l) * TORSO, at = (off) => [sx + Math.cos(l) * off, sy + Math.sin(l) * off + 8];
    T("trunk", `translate(${r1(o.hx)} ${r1(o.hy)}) rotate(${r1(o.lean)})`); T("head", `translate(5 ${-TORSO - 54}) rotate(${r1(o.head)} -4 30)`); T("pony", `rotate(${r1(pony)} -18 -22)`); T("bagcards", `translate(0 ${r1(bag)})`);
    for (const [n, off, a, b] of [["aF", -24, o.sF, o.eF], ["aB", 24, o.sB, o.eB]]) { const p = at(off); T(n, `translate(${r1(p[0])} ${r1(p[1])}) rotate(${r1(-a)})`); T(n + "2", `translate(0 ${UP}) rotate(${r1(-b)})`); }
    for (const [n, off, fx, fy, fr] of [["lF", o.hF, o.xF, o.yF, o.rF], ["lB", o.hB, o.xB, o.yB, o.rB]]) { const hx = o.hx + off, hy = o.hy + 4, [a, b] = bones(hx, hy, fx, fy - 12); T(n, `translate(${r1(hx)} ${r1(hy)}) rotate(${r1(-a)})`); T(n + "2", `translate(0 ${THIGH}) rotate(${r1(a - b)})`); T(n + "3", `translate(0 ${SHIN}) rotate(${r1(b + fr)})`); }
    const bl = (t + this.seed) % 3.7, blink = bl < 0.14 ? Math.abs(bl - 0.07) / 0.07 : 1;
    T("eyes", `translate(${r1(o.lx)} ${r1(o.ly - 2 + 2 * blink * 1)}) scale(1 ${Math.max(0.1, blink)})`);
    const m = t < this.talkUntil && s_(t * 17) > 0 ? "open" : this.mood; if (m !== this.lastMood) { this.lastMood = m; N.mouth.setAttribute("d", { smile: "M7 12Q13 18 20 11", open: "M7 10Q14 24 21 10Z", oh: "M11 13Q14 9 17 13Q14 19 11 13Z", calm: "M9 13H18" }[m]); N.mouth.setAttribute("fill", m === "open" || m === "oh" ? "#fff" : "none"); }
    const hand = (off, a, b) => { const p = at(off), q = a / R2D, w = (a + b) / R2D; return [p[0] + Math.sin(q) * UP + Math.sin(w) * FORE, p[1] + Math.cos(q) * UP + Math.cos(w) * FORE]; };
    const hF = hand(-24, o.sF, o.eF), hB = hand(24, o.sB, o.eB); this.hands = [hF, hB]; T("prop", `translate(${r1((hF[0] + hB[0]) / 2)} ${r1((hF[1] + hB[1]) / 2)})`);
  }
}

