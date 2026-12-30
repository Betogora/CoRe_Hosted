class Buehne {
  constructor(host, V, onPage) {
    Object.assign(this, { host, V, onPage, i: 0, p: 0, a: 0, b: 0, q: 1, t: 0, s: {}, cache: new Map(), tw: null, v: 0, walk: 0, dir: 1, look: { x: 0, y: 0 } });
    if (V.achse === "y") host.dataset.y = "";
    host.innerHTML = `<svg class="sz" viewBox="0 0 ${W} ${H}" aria-hidden="true"></svg><div class="seiten"></div><div class="oben"><button type="button" class="zur" aria-label="Zurück">${I(IC.l, 24, 2.2)}</button><button type="button" class="ueb">Überspringen</button></div>`; { const d = document.createElement("div"); d.className = "pkt"; d.setAttribute("role", "img"); if (V.punkte === "berg") host.querySelector(".seiten").before(d); else if (V.punkte) host.querySelector(".ueb").before(d); this.pkt = V.punkte ? d : null; }
    this.sz = host.querySelector(".sz"); this.box = host.querySelector(".seiten"); V.szene(this);
    host.querySelector(".zur").onclick = () => this.back(); host.querySelector(".ueb").onclick = () => { this.s.login = false; this.s.von = V.seiten[this.i].id; this.go(V.seiten.findIndex((x) => x.id === "konto")); };
    host.addEventListener("click", (e) => this.click(e)); this.drag();
    let last = performance.now(); const loop = (n) => { const dt = Math.min(0.05, (n - last) / 1000); last = n; if (!window.pause) this.frame(dt); requestAnimationFrame(loop); }; this.settle(); requestAnimationFrame(loop);
  }
  seite(i) {
    let c = this.cache.get(i); if (c) return c; const P = this.V.seiten[i], el = document.createElement("section"); el.className = "p p-" + P.id; el.innerHTML = P.html(this.s, this); this.box.append(el);
    c = { el, P, teile: [...el.querySelectorAll("[data-e]")], dinge: [], figs: [], seit: null };
    el.querySelectorAll("[data-ding]").forEach((g) => { const d = new Ding(g.dataset.ding); if (g.dataset.n) d.count = +g.dataset.n; d.a = d.to = +(g.dataset.a || 0); d.g = g; g.append(d.el); c.dinge.push(d); });
    el.querySelectorAll("[data-fig]").forEach((g) => { const f = machFigur((window.WAHL || { figur: 0 }).figur); f.act = g.dataset.fig; f.gs = +(g.dataset.s || 0.5); g.append(f.el); c.figs.push(f); });
    this.cache.set(i, c); if (i !== this.i) el.inert = true; return c;
  }
  drop(from) { for (const [k, c] of this.cache) if (k >= from) { c.el.remove(); this.cache.delete(k); } }
  set(k, v) { this.s[k] = v; this.drop(this.i + 1); this.V.neu?.(this); this.onWahl?.(); }
  settle() { const c = this.seite(this.i); this.cache.forEach((x, k) => { x.el.inert = k !== this.i; if (Math.abs(k - this.i) > 2 && k !== this.a) { x.el.remove(); this.cache.delete(k); } }); c.seit = this.t; const P = c.P, z = this.host.querySelector(".zur"), u = this.host.querySelector(".ueb"); z.hidden = !this.i; u.hidden = ["konto", "plaene", "danach"].includes(P.id); if (this.pkt) { const n = this.V.seiten.length - 1; this.pkt.innerHTML = Array.from({ length: n }, (_, k) => `<i class="${k < this.i ? "da" : k === this.i ? "jetzt" : ""}"></i>`).join(""); this.pkt.setAttribute("aria-label", `Schritt ${this.i + 1} von ${n}`); this.pkt.style.visibility = this.i === n || this.s.login ? "hidden" : ""; } this.host.querySelector(".oben").style.color = P.hell ? "#fff" : ""; P.an?.(c.el, this); this.onPage?.(this.i); }
  /** Nächste sichtbare Seite in Richtung d; Reaktionen ohne Antwort entfallen. */
  nachbar(d) { let j = this.i + d; while (this.V.seiten[j]?.aus?.(this.s)) j += d; return j; }
  /** Ein Weg führt immer von einer Seite a zu einer Seite b, q läuft dabei von 0 bis 1. Weite Sprünge blenden über und laufen nur das letzte Stück. */
  go(i, ms) {
    i = clamp(i, 0, this.V.seiten.length - 1); const n = this.V.seiten;
    if (this.a !== this.b) { if (i !== this.a && i !== this.b) { this.warte = i; if (this.tw) { const k = this.tw.t / this.tw.d; this.tw.d *= 0.55; this.tw.t = k * this.tw.d; } else this.lauf(1, 500); return; } if (this.i === i && this.tw) return; this.i = i; this.lauf(i === this.b ? 1 : 0, ms); this.settle(); return; }
    if (i === this.i) return; const d = Math.sign(i - this.i); this.leer = i !== this.nachbar(d); this.a = this.i;
    if (this.leer) { if (!RUHIG) this.blende(); let j = i - d; while (n[j]?.aus?.(this.s)) j -= d; this.a = n[j] ? j : i - d; }
    this.b = this.i = i; this.q = 0; this.V.weg?.(this); this.lauf(1, ms); this.settle();
  }
  lauf(zu, ms) { const rest = Math.abs(zu - this.q); this.tw = { a: this.q, b: zu, t: 0, d: RUHIG ? 0.001 : ms ? ms / 1000 : Math.max(0.3, (this.V.dauerVon ? this.V.dauerVon(this) : this.V.dauer) / 1000 * rest) }; }
/** Weiter Sprung: Erst verschwindet das Alte bis auf die Himmelsfarbe, dann wird das Neue sichtbar. Beides ist nie zugleich zu sehen. */
  blende() { this.host.querySelectorAll(":scope>.decke").forEach((e) => e.remove()); const d = document.createElement("div"); d.className = "decke"; d.setAttribute("inert", ""); d.style.background = this.host.querySelector("[data-sky]")?.getAttribute("fill") || "#fff";
    [...this.host.querySelectorAll(":scope>.sz,:scope>.vorn"), this.cache.get(this.i)?.el].filter(Boolean).forEach((e) => { const k = e.cloneNode(true), c = getComputedStyle(e), r = e.getBoundingClientRect(), h = this.host.getBoundingClientRect(), f = h.width / this.host.offsetWidth || 1; Object.assign(k.style, { position: "absolute", left: (r.left - h.left) / f + "px", top: (r.top - h.top) / f + "px", right: "auto", bottom: "auto", width: c.width, height: c.height, zIndex: "auto" }); d.append(k); k.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 170, fill: "forwards" }); });
    this.host.append(d); d.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, delay: 190, fill: "both" }).onfinish = () => d.remove(); }
  ruhe() { this.a = this.b = this.i; this.q = 1; this.p = this.i; this.tw = null; this.leer = false; this.warte = null; }
  spiele(i, key, v) { clearTimeout(this.gleich); clearTimeout(this.gespielt); this.drop(0); delete this.s[key]; delete this.s["x_" + key]; this.i = i; this.ruhe(); this.V.neu?.(this); this.settle(); this.gespielt = setTimeout(() => { if (this.i !== i) return; const el = this.cache.get(i).el; if (key === "sem" && v !== "") { this.set("sem", +v); this.semZeigen(this.cache.get(i)); } else if (v === "") el.querySelector(`[data-leer="${key}"]`)?.click(); else if (key === "plan") el.querySelector(`[data-plan="${v}"]`).click(); else if (key === "karte1") { el.querySelector("[data-open]").click(); setTimeout(() => this.i === i && el.querySelector(`[data-rate="${v}"]`).click(), 900); } else el.querySelector(`[data-set="${key}"][data-v="${v}"]`)?.click(); }, 450); }
  next() { if (this.i < this.V.seiten.length - 1) this.go(this.nachbar(1)); }
  back() { const c = this.cache.get(this.i); if (c?.P.zurueck?.(c.el, this)) return; if (this.i) this.go(this.nachbar(-1)); }
  neu() { clearTimeout(this.gleich); this.s = {}; this.drop(0); this.i = 0; this.ruhe(); this.V.neu?.(this); this.settle(); }
  frame(dt) {
    this.t += dt; if (this.tw) { const w = this.tw; w.t += dt; const k = clamp(w.t / w.d); this.q = lerp(w.a, w.b, (this.V.kurve || ease)(k)); if (k >= 1) { const z = this.warte; this.i = w.b ? this.b : this.a; this.ruhe(); if (z != null && z !== this.i) this.go(z); } }
    this.p = lerp(this.a, this.b, this.a === this.b ? 0 : this.q); const weg = this.a !== this.b; this.seite(this.b); if (weg && !this.leer) this.seite(this.a);
    this.V.bild(this, dt);
    this.cache.forEach((c, i) => { const on = i === this.b || (weg && !this.leer && i === this.a); c.el.style.display = on ? "" : "none"; if (!on) return; c.teile.forEach((e) => this.V.setzen(this, c, e, +e.dataset.e, !weg ? 0 : i === this.b ? 1 : -1));
      const an = i === this.i && c.seit !== null ? this.t - c.seit : 0; c.dinge.forEach((x) => { if (x.g.dataset.auf) x.to = an > +x.g.dataset.auf ? +(x.g.dataset.ziel ?? 1) : +(x.g.dataset.a || 0); x.frame(this.t, dt, this.look); }); c.figs.forEach((f) => f.frame(this.t, dt, { s: f.gs })); });
  }
  drag() {
    let o = null; const h = this.host, y = this.V.achse === "y";
    h.addEventListener("pointermove", (e) => { const r = h.getBoundingClientRect(); this.look = { x: clamp((e.clientX - r.left) / r.width * 2 - 1, -1, 1), y: clamp((e.clientY - r.top) / r.height * 2 - 1, -1, 1) }; if (!o) return; const z = r.width / W, dx = (e.clientX - o.x) / z, dy = (e.clientY - o.y) / z, q0 = y ? -dy / H * 1.6 : -dx / W; if (!o.on) { if (Math.abs(y ? dy : dx) < 12 || Math.abs(y ? dx : dy) > Math.abs(y ? dy : dx)) return; if (this.a !== this.b) return; o.on = true; h.setPointerCapture(e.pointerId); }
      const q = clamp(q0, -1, 1), z1 = this.nachbar(Math.sign(q) || 1); if (!this.V.seiten[z1] || (this.V.seiten[this.i].id === "konto" && q > 0)) { if (this.a !== this.b) { this.b = this.a; this.q = 1; } return; } if (this.b !== z1) { this.a = this.i; this.b = z1; this.leer = false; this.V.weg?.(this); } this.q = Math.min(0.9, Math.abs(q)); });
    h.addEventListener("pointerdown", (e) => { if (e.target.closest("input,[data-m]")) return; o = { x: e.clientX, y: e.clientY }; });
    const end = () => { if (!o) return; const on = o.on; o = null; if (!on) return; this.gezogen = performance.now(); if (this.a === this.b) return; if (this.q > 0.14) { this.i = this.b; this.lauf(1); this.settle(); } else this.lauf(0, 260); };
    h.addEventListener("pointerup", end); h.addEventListener("pointercancel", end);
  }
  click(e) {
    const b = e.target.closest("button"); if (!b || performance.now() - (this.gezogen || 0) < 250) return; const c = this.cache.get(this.i), D = b.dataset; if (!c?.el.contains(b) || (this.a !== this.b && this.q < 0.6)) return;
    if ("next" in D) { if (c.P.id === "sem") { this.s.sem ??= 1; delete this.s.x_sem; this.onWahl?.(); } this.next(); }
    else if ("leer" in D) { delete this.s[D.leer]; if (D.leer === "fach") { delete this.s.faecher; c.el.querySelectorAll("[data-fach]").forEach((x) => x.setAttribute("aria-checked", false)); c.el.querySelector("[data-fw]").disabled = true; } this.s["x_" + D.leer] = 1; c.el.querySelectorAll("[data-set]").forEach((x) => x.setAttribute("aria-pressed", false)); this.drop(this.i + 1); this.V.neu?.(this); this.onWahl?.(); this.next(); }
    else if ("login" in D) { this.s.login = D.login === "1"; const k = this.V.seiten.findIndex((x) => x.id === "konto"); this.drop(k); if (k === this.i) this.settle(); else this.go(k); }
    else if ("set" in D) { delete this.s["x_" + D.set]; this.set(D.set, D.v); b.parentElement.closest("[role=group]")?.querySelectorAll("[data-set]").forEach((x) => x.setAttribute("aria-pressed", x === b)); if (c.P.wahl) c.P.wahl(c.el, this, b, c); else { const at = this.i; this.gleich = setTimeout(() => this.i === at && this.next(), RUHIG ? 0 : 260); } }
    else if ("open" in D) { b.closest(".st,.fk").classList.add("open"); c.P.offen?.(c.el, this); }
    else if ("rate" in D) { if (c.P.rate) c.P.rate(c.el, this, +D.rate); else { this.set(c.P.id, +D.rate); this.next(); } }
    else if ("quiz" in D) { const g = b.parentElement; g.querySelectorAll("button").forEach((x) => { x.className = x.dataset.quiz === "1" ? "ok" : x === b ? "no" : ""; x.querySelector("u").innerHTML = x.className ? `<span style="color:#fff;display:grid">${I(x.className === "ok" ? IC.ok : IC.x, 12, 3)}</span>` : ""; }); }
    else if ("sem" in D) { const n = D.sem === "0" ? 0 : clamp((this.s.sem || 1) + +D.sem, 1, 14); this.set("sem", n); this.semZeigen(c); }
    else c.P.klick?.(c.el, this, b, c);
  }
  semZeigen(c) { const n = this.s.sem ?? 1, q = (x) => c.el.querySelector(x), z = q("[data-zahl]"); if (z) { z.textContent = n === 0 ? "–" : n === 14 ? "14+" : n; if (!RUHIG) z.animate([{ scale: 0.8 }, { scale: 1.08 }, { scale: 1 }], { duration: 260, easing: "ease-out" }); } c.dinge.forEach((d) => { if (d.name === "turm") d.count = Math.max(1, n); }); }
}
const cta = (t = "Weiter", q = "") => `<div class="cta" data-e=".5"><button type="button" class="w" data-next>${t}</button>${q}</div>`;
const LOGIN = `<button type="button" class="q" data-login="1">Ich habe schon einen Account</button>`;
const kopfText = (h, p = "", x = "") => `<div class="txt" ${x}><h2 data-e="0">${h}</h2>${p ? `<p data-e=".25">${p}</p>` : ""}</div>`;
const gruppe = (key, o, f, s, cls = "") => `<div class="${cls}" role="group">${Object.entries(o).map(([v, l], i) => f(v, l, i, `type="button" data-set="${key}" data-v="${v}" aria-pressed="${s[key] === v}"`)).join("")}</div>`;
/** Gleichmäßiges Tempo mit weichem Anfang und Ende, damit niemand rennt. */
const gehen = (t) => { const a = 0.22; return t < a ? t * t / (2 * a * (1 - a)) : t > 1 - a ? 1 - (1 - t) ** 2 / (2 * a * (1 - a)) : (t - a / 2) / (1 - a); };

