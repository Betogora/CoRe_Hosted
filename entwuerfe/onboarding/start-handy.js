document.title = "Onboarding auf dem Handy"; document.body.innerHTML = `<div class="buehne" id="b"></div>`;
{ const host = document.getElementById("b"), mass = () => { const z = Math.min(innerWidth / 390, innerHeight / H), breit = Math.round(innerWidth / z), neu = breit > 392 ? breit : 390, anders = neu !== W; W = neu; host.style.width = W + "px"; host.style.setProperty("--z", innerWidth / W); return anders; };
  mass(); const B = window.B = new Buehne(host, V); let r;
  /* Die Tastatur macht den Bildschirm auch niedriger; dann bleibt die Größe, sonst springt das Feld unter dem Finger. */
  addEventListener("resize", () => { clearTimeout(r); r = setTimeout(() => { if (/INPUT/.test(document.activeElement.tagName) || !mass()) return; B.ruhe(); if (B.V.seiten[B.i].id !== "konto") B.drop(0); V.szene(B); B.settle(); }, 80); });
  addEventListener("keydown", (e) => { if (/INPUT/.test(document.activeElement.tagName)) return; if (e.key === "ArrowRight" && !gesperrt(B)) B.next(); if (e.key === "ArrowLeft") B.back(); }); appAnfang(B); }
