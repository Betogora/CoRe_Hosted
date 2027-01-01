document.title = "Onboarding auf dem Laptop: Unterwegs"; document.body.innerHTML = `<div class="buehne" id="b"></div>`;
{ const host = document.getElementById("b"), mass = () => { const z = Math.min(innerHeight / 800, innerWidth / 1180); W = Math.round(innerWidth / z); host.toggleAttribute("data-eng", W < 1290); host.style.cssText = `width:${W}px;height:${innerHeight / z}px;transform:scale(${z})`; return Math.max(0, Math.round(innerHeight / z) - 800); };
  const oben = mass(), roh = V.szene; V.szene = (b) => { b.oben = b.oben ?? oben; roh(b); }; const B = window.B = new Buehne(host, V); let r;
  const marke = document.createElement("b"); marke.className = "marke"; marke.textContent = "CoRe"; host.querySelector(".zur").after(marke);
  addEventListener("resize", () => { clearTimeout(r); r = setTimeout(() => { B.oben = mass(); B.ruhe(); if (B.V.seiten[B.i].id !== "konto") B.drop(0); V.szene(B); B.settle(); }, 80); });
  addEventListener("keydown", (e) => { if (/INPUT/.test(document.activeElement.tagName)) return; if (e.key === "ArrowRight" && !gesperrt(B)) B.next(); if (e.key === "ArrowLeft") B.back(); }); appAnfang(B); }
