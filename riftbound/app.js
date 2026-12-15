// Riftbound kolekcija: baza karata (riftcodex.com), kolekcija korisnika i predlog špila.
// PRECONS dolazi iz data/precons.js, SPILOVI iz data/proizvodi.js. Kartice: coll (Moja kolekcija), kolekcionar (vrednost i setovi), album (Albumi), proizvodi (Proizvodi), add (Dodaj karte), deck (Predlog špila), backup (Rezervna kopija).
(() => {
  const DOMAINS = ["Fury", "Calm", "Mind", "Body", "Chaos", "Order"];
  const DCOL = { Fury: "var(--fury)", Calm: "var(--calm)", Mind: "var(--mind)", Body: "var(--body)", Chaos: "var(--chaos)", Order: "var(--order)" };
  const API = "https://api.riftcodex.com";
  const K_COLL = "rb-kolekcija", K_COLL_T = "rb-kolekcija-vreme", K_THEME = "rb-theme", K_TAB = "rb-tab-v2", K_SORT = "rb-coll-sort", K_FX = "rb-efekat";
  const DB_TTL = 7 * 864e5; // baza karata se osvežava jednom nedeljno
  const DB_VER = 2;         // oblik karte u kešu (2: tekst sa simbolima, TCGplayer broj); promena → baza se ponovo preuzima

  /* ============ pomoćne ============ */
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const norm = (s) => String(s || "").toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  const compactNorm = (s) => norm(s).replace(/\s+/g, "");
  const SEARCH_ALIASES = { "marau spire": "marai spire", "ornn forge": "ornns forge" };
  // "ogs-013-024" → "ogs-013"; alt art "ven-042a-166" → "ven-042"
  const baseCode = (rid) => { const p = String(rid || "").toLowerCase().split("-"); return p.length >= 2 ? p[0] + "-" + p[1].replace(/[a-z]+$/, "") : p[0]; };
  // ime bez „(Starter)“, „(Alternate Art)“…; „Vi - Destructive“ i „Vi, Destructive“ daju isto
  const nameKey = (n) => norm(String(n || "").replace(/\s*\([^)]*\)\s*/g, " "));
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
  };
  // Keš baze karata ide u IndexedDB (localStorage je mali i deli se sa ostalim aplikacijama preko file://).
  const idb = {
    open() { return new Promise((res, rej) => { const r = indexedDB.open("riftbound", 1); r.onupgradeneeded = () => r.result.createObjectStore("kv"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); },
    async get(k) { try { const db = await this.open(); return await new Promise((res) => { const q = db.transaction("kv").objectStore("kv").get(k); q.onsuccess = () => res(q.result); q.onerror = () => res(null); }); } catch { return null; } },
    async set(k, v) { try { const db = await this.open(); await new Promise((res) => { const t = db.transaction("kv", "readwrite"); t.objectStore("kv").put(v, k); t.oncomplete = res; t.onerror = res; }); } catch { /* bez keša */ } },
  };

  let ALL = [];           // sve karte iz baze, sa svim izdanjima (kompletiranje setova i cene)
  let DB = [];            // jedna karta po imenu
  let BY = new Map();     // kod (i alt kodovi) → karta
  let BYNAME = new Map(); // nameKey → karta
  let COLL = {};          // kod → broj primeraka
  let UNRESOLVED = [];
  const state = { tab: store.get(K_TAB) || "coll", legend: null, q: "", dom: new Set(), type: "", set: "", mine: true, limit: 120, addQ: "", addSet: "", addLimit: 30, impText: "",
    cset: "", csort: "num", crar: "", climit: 60,
    sort: (store.get(K_SORT) || {}).s || "set", desc: !!(store.get(K_SORT) || {}).d };

  /* ============ tema (kao u ostalim aplikacijama) ============ */
  const themeBtn = $("#theme-btn");
  const SUN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
  const MOON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';
  const applyTheme = (t) => { if (t) document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme; };
  const isDark = () => (document.documentElement.dataset.theme ? document.documentElement.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches);
  function themeIcon() { const l = isDark() ? "Svetla tema" : "Tamna tema"; themeBtn.innerHTML = isDark() ? SUN : MOON; themeBtn.title = l; themeBtn.setAttribute("aria-label", l); }
  applyTheme(store.get(K_THEME)); themeIcon();
  themeBtn.addEventListener("click", () => { const t = isDark() ? "light" : "dark"; applyTheme(t); store.set(K_THEME, t); themeIcon(); });

  /* ============ efekat na slikama (od 1.6.2): crno-bele zrnaste karte, boja na prelaz mišem; prekidač u zaglavlju ============ */
  const fxBtn = $("#fx-btn");
  function applyFx(on) {
    document.documentElement.classList.toggle("fx-off", !on);
    fxBtn.setAttribute("aria-pressed", String(on));
    fxBtn.title = on ? "Efekat na slikama je uključen (crno-bele karte, boja kad pređeš mišem) - klikni da isključiš" : "Efekat na slikama je isključen (karte su u boji) - klikni da uključiš";
  }
  applyFx(store.get(K_FX) !== false);
  fxBtn.addEventListener("click", () => { const on = document.documentElement.classList.contains("fx-off"); applyFx(on); store.set(K_FX, on); });

  /* ============ baza karata ============ */
  async function loadDB(force) {
    const cached = await idb.get("cards");
    if (cached && !force && cached.v === DB_VER && Date.now() - cached.t < DB_TTL) return cached.cards;
    const out = []; let page = 1, pages = 1;
    do {
      const r = await fetch(`${API}/cards?size=100&page=${page}&sort=collector_number`);
      if (!r.ok) throw new Error("HTTP " + r.status);
      const j = await r.json(); pages = j.pages || 1;
      for (const c of j.items || []) out.push(slim(c));
      const bar = $("#progbar"), txt = $("#progtxt");
      if (bar) bar.style.width = (page / pages * 100) + "%";
      if (txt) txt.textContent = `${page} / ${pages}`;
      page++;
    } while (page <= pages);
    await idb.set("cards", { t: Date.now(), v: DB_VER, cards: out });
    return out;
  }
  function slim(c) {
    const cl = c.classification || {}, a = c.attributes || {}, m = c.metadata || {};
    return {
      rid: c.riftbound_id, code: baseCode(c.riftbound_id), pc: c.public_code, name: c.name,
      type: cl.type || "", sup: cl.supertype || "", rar: cl.rarity || "", dom: (cl.domain || []).filter((d) => DOMAINS.includes(d)),
      e: a.energy, m: a.might, p: a.power, txt: (c.text && c.text.plain) || "", set: (c.set && c.set.set_id) || "", setl: (c.set && c.set.label) || "",
      rich: (c.text && c.text.rich) || "", fl: (c.text && c.text.flavour) || "", tp: c.tcgplayer_id || "",
      img: (c.media && c.media.image_url) || "", tags: c.tags || [], or: c.orientation || "portrait",
      alt: !!(m.alternate_art || m.overnumbered || m.signature),
    };
  }
  function indexDB(cards) {
    ALL = cards; UNIT = null; DECKS = null;
    const best = new Map(); // po kodu, prednost ne-alt verziji
    // Ista karta bez slova u broju ima prednost nad onom sa slovom: riftcodex npr. „ven-110a-166 Mel, Defiant Soul“
    // (alternativni crtež) ne označi kao alt, pa se prikazivao pogrešan crtež (1.7.1). Samo za isto ime: u promo
    // setovima pod istim kodom zna da bude druga karta (opp-007 / opp-007b), i ta veza kod → karta mora da ostane.
    const sfx = (c) => /\d[a-z]+$/.test(String(c.rid || "").toLowerCase().split("-")[1] || "");
    for (const c of cards) {
      if (!c.code) continue;
      const prev = best.get(c.code);
      if (!prev || (prev.alt && !c.alt) || (!prev.alt && !c.alt && sfx(prev) && !sfx(c) && nameKey(prev.name) === nameKey(c.name))) best.set(c.code, c);
    }
    const byN = new Map();  // jedna karta po imenu + tipu (overnumbered / starter / alt se spajaju)
    for (const c of best.values()) {
      // Token karte ostaju u bazi da bi mogle da se unesu u kolekciju.
      // Generator ih zasebno isključuje iz glavnog špila.
      const k = nameKey(c.name) + "|" + c.type, prev = byN.get(k);
      if (!prev || (prev.alt && !c.alt)) byN.set(k, c);
    }
    DB = [...byN.values()];
    BY = new Map();
    for (const c of best.values()) { const k = byN.get(nameKey(c.name) + "|" + c.type); if (k) BY.set(c.code, k); }
    BYNAME = new Map(); for (const c of DB) { const k = nameKey(c.name); if (!BYNAME.has(k)) BYNAME.set(k, c); }
    // kolekcija sa kodovima alt verzija → glavna verzija
    for (const [k, v] of Object.entries(COLL)) { const c = BY.get(k); if (c && c.code !== k) { COLL[c.code] = (COLL[c.code] || 0) + v; delete COLL[k]; } }
  }
  /* ============ dopunske karte sa TCGplayer-a (od 1.8.0) ============ */
  // Riftcodex nema sve karte (Vendetta tokeni kao „Shadow Clone // Tentacle“ VEN-T05, ceo set Radiance…).
  // Server uz cene šalje sažet spisak TCGplayer karata (PRICES.karte); ovde se od njega naprave karte istog oblika
  // kao `slim`, ali SAMO za kod i ime kojih riftcodex nema - postojeće karte i njihovi kodovi se nikad ne menjaju.
  let RC = []; // karte sa riftcodex-a (bez dopune)
  let EXTRA_N = 0;
  const TCG_TYPE = { "Champion Unit": ["Unit", "Champion"], "Signature Spell": ["Spell", "Signature"], "Signature Gear": ["Gear", "Signature"], "Signature Unit": ["Unit", "Signature"] };
  const IMG_ALT = new Map(); // slika sa riftbound.gg → TCGplayer slika, ako prva ne postoji
  function extraCards() {
    const list = PRICES && PRICES.karte; if (!list || !list.length) return [];
    const codes = new Set(RC.map((c) => c.code)), names = new Set(RC.map((c) => nameKey(c.name)));
    const num = (v) => { const n = parseInt(String(v ?? "").split("//")[0], 10); return Number.isFinite(n) ? n : null; };
    const strip = (h) => String(h || "").replace(/<[^>]*>?/g, " ").replace(/\s+/g, " ").trim();
    const out = [];
    for (const k of list) {
      const [first, total] = String(k.no || "").split("//")[0].split("/").map((x) => x.trim().replace(/\*/g, ""));
      const rid = `${k.s}-${first}${total && /^\d+$/.test(total) ? "-" + total : ""}`.toLowerCase();
      const code = baseCode(rid);
      if (!/^[a-z0-9]{1,8}-[a-z0-9]{1,8}$/.test(code) || codes.has(code) || names.has(nameKey(k.n))) continue;
      const parts = String(k.t || "").split(";").map((x) => x.trim());
      const tx = String(k.tx || "").replace(/>\/(strong|em|b|i)>/gi, "</$1>"); // TCGplayer ponekad piše „:>/strong>“
      const [type, sup] = TCG_TYPE[parts[0]] || [parts[0] || "", parts.includes("Token") ? "Token" : ""];
      // TCGplayer za neke karte nema sliku (ic = 0, npr. tokeni Mech // Buff, Mech // Recruit) - tada slika sa riftbound.gg (dotgg) po kodu;
      // tako i za bojna polja: TCGplayer ih (Radiance) ima samo kao 286×400
      const tcgImg = String(k.img || "").replace(/_200w\.jpg$/, "_in_1000x1000.jpg"), ggImg = `https://static.dotgg.gg/riftbound/cards/${k.s.toUpperCase()}-${first}.webp`;
      if (k.ic !== 0 && type === "Battlefield" && tcgImg) IMG_ALT.set(ggImg, tcgImg);
      out.push({
        rid, code, pc: `${k.s}-${first}`.toUpperCase(), name: k.n, type, sup, rar: k.r || "",
        dom: String(k.d || "").split(";").map((x) => x.trim()).filter((d) => DOMAINS.includes(d)),
        e: num(k.e), m: num(k.m), p: num(k.p), txt: strip(tx), rich: tx ? `<p>${tx}</p>` : "", fl: strip(k.fl),
        set: k.s, setl: k.sl || k.s, img: k.ic === 0 || type === "Battlefield" ? ggImg : tcgImg,
        tags: String(k.tag || "").split(";").map((x) => x.trim()).filter(Boolean), or: type === "Battlefield" ? "landscape" : "portrait",
        alt: /\(/.test(k.n) || /\d[a-z]+$/i.test(first) || (total && +first > +total) || false, tp: String(k.id), src: "tcg",
      });
    }
    return out;
  }
  // baza = riftcodex + dopuna; ponovo kad stignu cene (spisak TCGplayer karata stiže sa njima)
  function indexAll() { const ex = extraCards(); EXTRA_N = ex.length; indexDB(ex.length ? RC.concat(ex) : RC); }

  function resolve(code, name) {
    if (code) { const c = BY.get(code.toLowerCase()); if (c) return c; }
    return name ? BYNAME.get(nameKey(name)) || null : null;
  }
  function seedCollection() {
    const coll = {}; UNRESOLVED = [];
    for (const d of PRECONS) for (const [q, code, name] of d.cards) {
      const c = resolve(code, name);
      if (!c) { UNRESOLVED.push(name); continue; }
      coll[c.code] = (coll[c.code] || 0) + q;
    }
    return coll;
  }
  function checkSeeds() { UNRESOLVED = []; for (const d of PRECONS) for (const [, code, name] of d.cards) if (!resolve(code, name)) UNRESOLVED.push(name); }
  function saveColl() {
    store.set(K_COLL, COLL); store.set(K_COLL_T, Date.now());
    renderStats();
    const total = $(".collection-counts div:first-child strong");
    const unique = $(".collection-counts div:last-child strong");
    if (total) total.textContent = Object.values(COLL).reduce((a, n) => a + (Number(n) || 0), 0);
    if (unique) unique.textContent = Object.values(COLL).filter((n) => Number(n) > 0).length;
    serverSave();
  }

  // Čuvanje u save/riftbound-kolekcija.json preko malog servera (server.py, Pokreni.bat).
  // Pregledač stranici otvorenoj iz fajla (file://) ne pamti dozvolu za folder, pa je
  // ranije pri svakom otvaranju tražio dozvolu; server upisuje sam, bez pitanja.
  // Bez servera (dupli klik na index.html) kolekcija ostaje samo u pregledaču.
  let SERVER = false;     // aplikacija je otvorena preko servera
  // Web verzija (GitHub Pages, od 1.5.0): objavi_web.py u objavljeni index.html ubaci window.RB_WEB = true.
  // Tada nema servera: kolekcija je posetiočeva (u njegovom pregledaču, kreće prazna), cene su iz data/cene.json.
  const WEB = !!window.RB_WEB;
  // Paket za preuzimanje (paket.py ubaci window.RB_EMPTY = true): kolekcija kreće prazna, bez korisnikovih špilova.
  const NOSEED = WEB || !!window.RB_EMPTY;
  let saveFile = "";      // pun put do save/riftbound-kolekcija.json (javlja server)
  let saveStateMessage = "";
  let saveWarn = false;   // čuvanje u folder ne radi → upozorenje u gornjoj traci
  let saving = null, saveAgain = false, saveTimer = 0;
  function setSaveMsg(text, warn) {
    saveStateMessage = text; saveWarn = warn;
    const msg = $("#save-status"); if (msg) msg.textContent = text;
    renderStats();
  }
  async function serverLoad() {
    if (WEB) {
      setSaveMsg("Kolekcija se čuva u ovom pregledaču, na ovom računaru. Povremeno napravi rezervnu kopiju (dugme ispod) - ako obrišeš podatke pregledača, kolekcija nestaje.", false);
      return null;
    }
    if (!location.protocol.startsWith("http")) {
      setSaveMsg("Aplikacija je otvorena kao fajl, pa se kolekcija čuva samo u ovom pregledaču. Otvori je prečicom na desktopu (Pokreni.bat) da bi se čuvala u folder save.", true);
      return null;
    }
    try {
      const r = await fetch("/api/kolekcija", { cache: "no-store" });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const j = await r.json();
      SERVER = true; saveFile = j.fajl || "";
      setSaveMsg(j.kolekcija ? "Kolekcija je učitana iz foldera save i čuva se automatski pri svakoj izmeni." : "Kolekcija će se automatski čuvati u folder save pri svakoj izmeni.", false);
      return j;
    } catch {
      setSaveMsg("Server aplikacije ne odgovara, pa se kolekcija čuva samo u ovom pregledaču. Pokreni aplikaciju prečicom na desktopu.", true);
      return null;
    }
  }
  // Upisi idu jedan za drugim (uz kratko čekanje, da brzi klikovi na +/- budu jedan upis);
  // izmene tokom upisa spajaju se u još jedan upis sa najnovijim stanjem.
  function serverSave() {
    if (!SERVER) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      if (saving) { saveAgain = true; return; }
      saving = (async () => { do { saveAgain = false; await putCollection(); } while (saveAgain); })().finally(() => { saving = null; });
    }, 300);
  }
  async function putCollection() {
    try {
      const r = await fetch("/api/kolekcija", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(COLL) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "HTTP " + r.status);
      setSaveMsg(`Automatski sačuvano u folder save u ${j.vreme}.`, false);
      serverSaveCsv();
    } catch (err) {
      setSaveMsg(`Čuvanje u folder save nije uspelo (${err.message === "Failed to fetch" ? "server ne radi" : err.message}). Izmene su za sada sačuvane samo u pregledaču; pokreni aplikaciju ponovo prečicom.`, true);
    }
  }

  /* ============ CSV kopija kolekcije (od 1.9.0) ============ */
  // Za Excel: tačka-zarez, decimalni zarez, UTF-8 sa BOM-om (da se č/ć/đ vide). Vraća se preko „Učitaj fajl“ /
  // „Učitaj iz teksta“ - za vraćanje su bitne samo kolone Kod i Primeraka.
  const CSV_HEAD = ["Kod", "Ime", "Set", "Tip", "Retkost", "Domen", "Primeraka", "Cena USD", "Ukupno USD"];
  function csvText() {
    const U = PRICES ? unitPrices() : null;
    const cell = (v) => { const s = String(v ?? ""); return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const money = (v) => (v == null ? "" : v.toFixed(2).replace(".", ","));
    const rows = Object.entries(COLL).filter(([, q]) => q > 0).map(([code, q]) => {
      const c = BY.get(code), v = U && c ? U.get(c.code)?.v : null;
      return { code, c, q, v };
    }).sort((a, b) => (a.c?.set || "").localeCompare(b.c?.set || "") || a.code.localeCompare(b.code));
    const lines = [CSV_HEAD.join(";")].concat(rows.map(({ code, c, q, v }) => [
      code.toUpperCase(), c?.name, c ? `${c.setl || c.set}` : "", [c?.type, c?.sup].filter(Boolean).join(" "), c?.rar, (c?.dom || []).join(" + "),
      q, money(v), money(v == null ? null : v * q),
    ].map(cell).join(";")));
    return "\ufeff" + lines.join("\r\n") + "\r\n";
  }
  // CSV → { kod: broj } (kolone Kod i Primeraka; razdvajač ; , ili tab); null ako tekst nije CSV kopija
  function parseCsvBackup(text) {
    const lines = String(text).replace(/^\ufeff/, "").split(/\r?\n/).filter((l) => l.trim());
    if (!lines.length) return null;
    const sep = [";", "\t", ","].find((d) => lines[0].includes(d)); if (!sep) return null;
    const split = (l) => { const out = []; let cur = "", q = false; for (let i = 0; i < l.length; i++) { const ch = l[i];
      if (q) { if (ch === '"' && l[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
      else if (ch === '"') q = true; else if (ch === sep) { out.push(cur); cur = ""; } else cur += ch; } out.push(cur); return out.map((x) => x.trim()); };
    const head = split(lines[0]).map((h) => h.toLowerCase());
    const ki = head.indexOf("kod"), qi = head.findIndex((h) => h.startsWith("primerak"));
    if (ki < 0 || qi < 0) return null;
    const out = {};
    for (const l of lines.slice(1)) {
      const f = split(l), code = (f[ki] || "").toLowerCase(), q = parseInt(f[qi], 10);
      if (/^[a-z0-9]{1,8}-[a-z0-9]{1,8}$/.test(code) && q > 0) out[code] = Math.min(999, (out[code] || 0) + q);
    }
    return out;
  }
  let csvTimer = 0;
  function serverSaveCsv() { // posle uspešnog upisa JSON-a; greška ovde ne smeta glavnom čuvanju
    clearTimeout(csvTimer);
    csvTimer = setTimeout(() => fetch("/api/kolekcija-csv", { method: "PUT", headers: { "Content-Type": "text/csv; charset=utf-8" }, body: csvText() }).catch(() => {}), 500);
  }

  /* ============ pravila i predlog špila ============ */
  const isLegend = (c) => c.type === "Legend", isRune = (c) => c.type === "Rune", isBF = (c) => c.type === "Battlefield", isToken = (c) => c.sup === "Token" || c.type === "Token";
  const isMain = (c) => !isLegend(c) && !isRune(c) && !isBF(c) && !isToken(c);
  // šampion Legenda: iz naziva („Vi - Piltover Enforcer“), a kad ga naziv ne sadrži
  // („Master of Shadows“ je Zed), iz prvog taga
  const champOf = (leg) => {
    const fromName = leg.name.split(/\s+-\s+|,\s+/)[0].trim();
    return leg.tags.some((t) => norm(t) === norm(fromName)) ? fromName : leg.tags[0] || fromName;
  };
  const kartaWord = (n) => (n % 10 === 1 && n % 100 !== 11 ? "karta" : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? "karte" : "karata");
  const RAR = { Common: 1, Uncommon: 1.35, Rare: 1.75, Epic: 2.2, Showcase: 2.2, Promo: 1.5 };
  const CURVE = [{ k: "0–2", f: (e) => e <= 2, t: 13 }, { k: "3", f: (e) => e === 3, t: 9 }, { k: "4", f: (e) => e === 4, t: 8 }, { k: "5", f: (e) => e === 5, t: 5 }, { k: "6+", f: (e) => e >= 6, t: 4 }];
  const bucketOf = (e) => CURVE.findIndex((b) => b.f(e ?? 0));

  function legalFor(leg, c) {
    if (!isMain(c)) return false;
    if (c.dom.length && !c.dom.every((d) => leg.dom.includes(d))) return false;
    if (c.sup === "Signature" && !c.tags.some((t) => norm(t) === norm(champOf(leg)))) return false;
    return true;
  }
  function cardScore(leg, c) {
    const ch = norm(champOf(leg)), t = c.tags.map(norm);
    let s = RAR[c.rar] || 1;
    if (t.includes(ch)) s += 2.5;
    const lt = leg.tags.map(norm).filter((x) => x !== ch);
    if (t.some((x) => lt.includes(x))) s += 1;
    if (c.sup === "Champion") s += 0.5;
    if (c.sup === "Signature") s += 1;
    return s;
  }
  function buildDeck(leg) {
    const pool = (code) => COLL[code] || 0;
    const ch = norm(champOf(leg));
    const champs = DB.filter((c) => c.sup === "Champion" && c.type === "Unit" && norm(c.name).startsWith(ch + " ") && legalFor(leg, c));
    const chosen = champs.filter((c) => pool(c.code) > 0).sort((a, b) => (RAR[b.rar] || 1) - (RAR[a.rar] || 1))[0] || null;
    const used = new Map(), bucket = CURVE.map(() => 0), notes = [];
    let units = 0, spells = 0;
    if (chosen) { used.set(chosen.code, 1); bucket[bucketOf(chosen.e)]++; units++; }
    else if (champs.length) {
      notes.push({ w: true, t: `Nemaš odgovarajućeg Chosen Championa za ${leg.name} u kolekciji. Dodaj ${[...new Set(champs.map((c) => `„${c.name}“`))].join(" ili ")} da bi špil bio legalan.` });
    } else {
      notes.push({ w: true, t: `U bazi nema Champion jedinice za ${champOf(leg)} iz domena ${leg.dom.join(" + ")}, pa ovaj Legend nema Chosen Championa.` });
    }
    const cands = DB.filter((c) => legalFor(leg, c) && pool(c.code) > 0).map((c) => ({ c, s: cardScore(leg, c), max: Math.min(3, pool(c.code)) }));
    // pohlepno, jedna po jedna karta: ocena minus kazna za prepunjenu krivu i disbalans jedinica/spelova
    for (let picked = 0; picked < 39; picked++) {
      let best = null, bs = -1e9;
      for (const o of cands) {
        const u = used.get(o.c.code) || 0; if (u >= o.max) continue;
        const bi = bucketOf(o.c.e); let s = o.s;
        if (bucket[bi] >= CURVE[bi].t) s -= 1.1 * (bucket[bi] - CURVE[bi].t + 1);
        const isU = o.c.type === "Unit";
        if (isU && units >= 24) s -= 1.5;
        if (!isU && spells >= 19) s -= 1.5;
        s -= u * 0.15; // blaga prednost raznovrsnosti
        if (s > bs) { bs = s; best = o; }
      }
      if (!best) break;
      used.set(best.c.code, (used.get(best.c.code) || 0) + 1);
      bucket[bucketOf(best.c.e)]++; best.c.type === "Unit" ? units++ : spells++;
    }
    const main = [...used].map(([code, q]) => ({ c: BY.get(code), q: chosen && code === chosen.code ? q - 1 : q })).filter((x) => x.q > 0);
    const total = main.reduce((a, x) => a + x.q, 0) + (chosen ? 1 : 0);
    // Manjak karata javlja se odvojeno od nedostajućeg Chosen Championa: bez njega je 39/40
    // očekivano, jer njegov slot ne sme da se popuni proizvoljnom kartom.
    // Pohlepno biranje uzima svaki slobodan primerak, pa manje od 39 znači da legalnih karata nema dovoljno.
    const others = main.reduce((sum, x) => sum + x.q, 0);
    if (others < 39) {
      const n = 39 - others;
      notes.push({ w: true, t: `Fali još ${n} ${kartaWord(n)} iz domena ${leg.dom.join(" + ")}${chosen ? "" : " (pored Chosen Championa)"} - u kolekciji nema dovoljno legalnih karata.` });
    }

    // rune: proporcionalno kartama po domenu, 4–8 po domenu
    const dc = {}; leg.dom.forEach((d) => (dc[d] = 0));
    for (const x of main) for (const d of x.c.dom) if (d in dc) dc[d] += x.q;
    const sum = Object.values(dc).reduce((a, b) => a + b, 0) || 1;
    const owned = (d) => DB.filter((c) => isRune(c) && c.dom.includes(d)).reduce((a, c) => a + pool(c.code), 0);
    const runes = leg.dom.map((d) => ({ d, n: Math.round(12 * dc[d] / sum), own: owned(d) }));
    if (runes.length === 2) { runes[0].n = Math.max(4, Math.min(8, runes[0].n)); runes[1].n = 12 - runes[0].n; }
    else if (runes.length === 1) runes[0].n = 12;
    for (const r of runes) if (r.n > r.own) notes.push({ w: true, t: `Treba ${r.n} ${r.d} runa, imaš ${r.own}.` });

    // bojna polja: prvo iz istog precon-a, pa ostala koja imaš
    const pre = PRECONS.find((p) => { const c = resolve(p.legend, p.legendName); return c && c.code === leg.code; });
    const preBF = [];
    if (pre) { (pre.bf || []).forEach((k) => { const c = resolve(k); if (c) preBF.push(c); }); (pre.bfNames || []).forEach((n) => { const c = resolve(null, n); if (c) preBF.push(c); }); }
    const ownBF = DB.filter((c) => isBF(c) && pool(c.code) > 0);
    const bfs = [...new Map([...preBF.filter((c) => pool(c.code) > 0), ...ownBF].map((c) => [c.code, c])).values()].slice(0, 3);
    if (bfs.length < 3) notes.push({ w: true, t: `Imaš samo ${bfs.length} bojnih polja (treba 3).` });

    const missing = DB.filter((c) => legalFor(leg, c) && !pool(c.code)).map((c) => ({ c, s: cardScore(leg, c) }))
      .sort((a, b) => b.s - a.s || a.c.name.localeCompare(b.c.name)).slice(0, 12).map((x) => x.c);
    const quality = main.reduce((a, x) => a + x.q * cardScore(leg, x.c), 0) / Math.max(1, total - (chosen ? 1 : 0));
    return { leg, chosen, champs, main, total, bucket, units, spells, runes, bfs, notes, missing, quality };
  }
  function rankLegends() {
    return DB.filter((c) => isLegend(c) && COLL[c.code] > 0)
      .map((l) => { const d = buildDeck(l); return { l, d, score: (d.total >= 40 ? 100 : d.total * 2) + d.quality * 10 + (d.chosen ? 20 : 0) }; })
      .sort((a, b) => b.score - a.score);
  }

  /* ============ prikaz ============ */
  const domDots = (ds) => ds.map((d) => `<i class="dot" style="background:${DCOL[d]}" title="${d}"></i>`).join("");
  function renderStats() {
    const vals = Object.values(COLL);
    const legs = DB.filter((c) => isLegend(c) && COLL[c.code] > 0).length;
    $("#stats").innerHTML = `<span><b>${vals.filter((q) => q > 0).length}</b> različitih</span><span><b>${vals.reduce((a, b) => a + b, 0)}</b> ukupno</span><span><b>${legs}</b> legendi</span>${saveWarn ? `<button type="button" class="save-warn" data-tab="backup" title="${esc(saveStateMessage)}">Čuvanje u folder ne radi</button>` : ""}`;
  }
  function tileHTML(c, { qty, ctl, cls = "", tag, price } = {}) {
    const own = COLL[c.code] || 0;
    const land = c.or === "landscape" || isBF(c);
    return `<div class="tile ${land ? "land" : ""} ${cls}" data-code="${c.code}">
      <div class="img" data-open="${c.code}" title="${esc(c.name)}">${c.img ? `<img loading="lazy" src="${esc(c.img)}" alt="${esc(c.name)}" onerror="this.remove()">` : ""}<div class="ph">${esc(c.name)}</div>
        ${qty ? `<span class="qty">${qty}×</span>` : ""}${ctl && own ? `<span class="badge">${own}</span>` : ""}${tag ? `<span class="tag">${tag}</span>` : ""}${price != null ? `<span class="tag price">${usd(price)}</span>` : ""}</div>
      ${ctl ? `<div class="ctl"><button class="btn" data-d="-1" aria-label="Manje">−</button><span class="n">${own}</span><button class="btn" data-d="1" aria-label="Više">+</button><span class="nm" title="${esc(c.name)}">${esc(c.name)}</span></div>`
            : `<div class="nm" title="${esc(c.name)}">${esc(c.name)}</div>`}
    </div>`;
  }

  function renderDeck() {
    const ranked = rankLegends();
    if (!ranked.length) { $("#app").innerHTML = `<div class="status">Nemaš nijednog Legenda u kolekciji. Dodaj ga u kartici „Dodaj karte u kolekciju“.</div>`; return; }
    if (!state.legend || !ranked.find((r) => r.l.code === state.legend)) state.legend = ranked[0].l.code;
    const d = ranked.find((r) => r.l.code === state.legend).d;
    const maxB = Math.max(...d.bucket, 1);
    const all = boughtDecks(), changes = new Map(); // kod Legenda → predložene izmene njegovog kupljenog špila
    for (const b of all) { const r = deckChanges(b, all); if (r) changes.set(r.leg.code, r); }
    const izm = changes.get(state.legend), izmN = (code) => changes.get(code).out.reduce((s, x) => s + x.n, 0);
    const groups = CURVE.map((b, i) => ({ b, items: d.main.filter((x) => bucketOf(x.c.e) === i).sort((a, z) => (a.c.e ?? 0) - (z.c.e ?? 0) || a.c.name.localeCompare(z.c.name)) })).filter((g) => g.items.length);
    $("#app").innerHTML = `<div class="deckwrap">
      <div class="legends"><h2>Tvoje legende</h2><p class="hint">Poređane po tome koliko dobar špil možeš da složiš od karata koje imaš.</p>
        ${ranked.map((r, i) => `<button class="leg ${r.d.total < 40 ? "dis" : ""} ${r.l.code === state.legend ? "active" : ""}" data-leg="${r.l.code}">
          <img src="${esc(r.l.img)}" alt="" loading="lazy">
          <div><div class="t">${esc(r.l.name)}</div><div class="d">${domDots(r.l.dom)} ${r.l.dom.join(" · ")}</div>${changes.has(r.l.code) ? `<div class="kup">Kupljen${izmN(r.l.code) ? ` · ${izmN(r.l.code)} ${kartaWord(izmN(r.l.code))} za zamenu` : ""}</div>` : ""}</div>
          <div class="sc">${i === 0 ? "★ " : ""}${r.d.total}/40</div></button>`).join("")}
      </div>
      <div class="panel">
        <div class="top">
          <div class="heroes">
            <div class="lane"><span class="label">Legend</span>${tileHTML(d.leg)}</div>
            ${d.chosen ? `<div class="lane"><span class="label">Chosen Champion</span>${tileHTML(d.chosen)}</div>` : ""}
          </div>
          <div class="summary">
            <h2>${esc(d.leg.name)}</h2>
            <div class="kv">
              <div><span class="label">Glavni špil</span><b>${d.total}/40</b></div>
              <div><span class="label">Jedinice</span><b>${d.units}</b></div>
              <div><span class="label">Spelovi i oprema</span><b>${d.spells}</b></div>
              <div><span class="label">Domeni</span><span class="doms">${domDots(d.leg.dom)} ${d.leg.dom.join(" + ")}</span></div>
            </div>
            <div><span class="label">Kriva energije</span>
              <div class="curve">${d.bucket.map((n, i) => `<div class="col"><span class="v">${n}</span><div class="b" style="height:${n / maxB * 62}px"></div><span class="l">${CURVE[i].k}</span></div>`).join("")}</div></div>
            <ul class="notes">${d.notes.map((n) => `<li class="${n.w ? "warn" : ""}">${esc(n.t)}</li>`).join("") || "<li>Špil je kompletan: 40 karata, 12 runa i 3 bojna polja.</li>"}</ul>
            <div class="row deck-print"><button class="btn" type="button" id="deck-print" title="Spisak karata ovog špila sa stranom i mestom svake karte u albumima">Štampaj špil sa mestima u albumima</button>${ranked.length > 1 ? `<button class="btn" type="button" id="deck-print-all" title="Svaki špil na svojoj strani papira">Štampaj sve špilove (${ranked.length})</button>` : ""}</div>
          </div>
        </div>
        ${izm ? changesHTML(izm, albLocMap(albumLayout())) : ""}
        ${!d.chosen && d.champs.length ? `<section class="missing-panel"><h3>Nedostaje Chosen Champion</h3><p class="hint">Izaberi kartu da je pronađeš u bazi i dodaš u kolekciju. Karta se ne dodaje automatski.</p><div class="fan">${d.champs.map((c) => `<div class="suggest-card">${tileHTML(c, { tag: "nedostaje" })}<button class="btn" type="button" data-find-card="${esc(c.name)}">Pronađi za dodavanje</button></div>`).join("")}</div></section>` : ""}
        ${groups.map((g) => `<div class="lane"><span class="label">Energija ${g.b.k} · ${g.items.reduce((a, x) => a + x.q, 0)} karata</span><div class="fan">${g.items.map((x) => tileHTML(x.c, { qty: x.q })).join("")}</div></div>`).join("")}
        <div class="lane"><span class="label">Rune (12)</span><div class="runes">${d.runes.map((r) => `<div class="rune"><i class="dot" style="background:${DCOL[r.d]}"></i>${r.d}<b>${r.n}</b><span class="hint">imaš ${r.own}</span></div>`).join("")}</div></div>
        <div class="lane"><span class="label">Bojna polja</span><div class="bfs">${d.bfs.map((c) => tileHTML(c)).join("")}</div></div>
        <section class="missing-panel"><h3>Karte koje bi ojačale ovaj špil, a nemaš ih</h3><p class="hint">Najbolje ocenjene karte iz domena ovog Legenda koje trenutno nemaš. Izborom karte otvara se unos u kolekciju; karta se ne dodaje automatski.</p><div class="fan">${d.missing.map((c) => `<div class="suggest-card">${tileHTML(c, { tag: "nedostaje" })}<button class="btn" type="button" data-find-card="${esc(c.name)}">Pronađi za dodavanje</button></div>`).join("") || '<span class="hint">Ništa značajno ne fali.</span>'}</div></section>
      </div></div>`;
  }

  function filtered() {
    const q = norm(state.q);
    return DB.filter((c) => {
      if (state.mine && !(COLL[c.code] > 0)) return false;
      if (state.type && c.type !== state.type) return false;
      if (state.set && c.set !== state.set) return false;
      if (state.dom.size && !c.dom.some((d) => state.dom.has(d))) return false;
      if (q && !norm(c.name + " " + c.tags.join(" ") + " " + c.pc + " " + c.code).includes(q)) return false;
      return true;
    }).sort((a, b) => a.set.localeCompare(b.set) || a.code.localeCompare(b.code));
  }
  // „Ređaj po“ u Mojoj kolekciji (od 1.6.0). desc = podrazumevani smer kad se izabere; dugme ↑/↓ ga obrne.
  const SORTS = {
    set: { n: "Set i broj", desc: false },
    name: { n: "Ime", desc: false },
    energy: { n: "Energija", desc: false },
    might: { n: "Might", desc: true },
    deck: { n: "Kupljeni špil", desc: false },
    qty: { n: "Broj primeraka", desc: true },
    price: { n: "Cena", desc: true },
    rar: { n: "Retkost", desc: true },
  };
  const RAR_RANK = { Common: 1, Uncommon: 2, Rare: 3, Promo: 4, Epic: 5, Showcase: 6 }; // za ređanje (RAR_ORDER je spisak za Kolekcionar)
  // „Kupljeni špil“ samo za korisnikovu kolekciju (na webu i u paketu nema njegovih špilova); cena samo kad cene mogu da stignu
  const sortAvail = (k) => (k !== "deck" || !NOSEED) && (k !== "price" || SERVER || WEB);
  const saveSort = () => store.set(K_SORT, { s: state.sort, d: state.desc });
  let DECKS = null; // kod karte → indeksi kupljenih špilova (PRECONS) u kojima je
  function deckMap() {
    if (DECKS) return DECKS;
    DECKS = new Map();
    PRECONS.forEach((d, i) => {
      for (const [, code, name] of d.cards) {
        const c = resolve(code, name); if (!c) continue;
        const a = DECKS.get(c.code) || []; if (!a.includes(i)) a.push(i);
        DECKS.set(c.code, a);
      }
    });
    return DECKS;
  }
  // spisak → grupe { h: naslov ili null, cards }; karte bez vrednosti (runa nema energiju, spel nema Might…) idu u grupu na kraju
  function sortedGroups(list) {
    const dir = state.desc ? -1 : 1;
    const byName = (a, b) => a.name.localeCompare(b.name);
    const bySet = (a, b) => a.set.localeCompare(b.set) || a.code.localeCompare(b.code);
    const groupBy = (keyOf, label, emptyLabel) => {
      const m = new Map(), none = [];
      for (const c of list) { const k = keyOf(c); if (k == null) none.push(c); else { if (!m.has(k)) m.set(k, []); m.get(k).push(c); } }
      const groups = [...m].sort((a, b) => (a[0] - b[0]) * dir).map(([k, cards]) => ({ h: label(k), cards: cards.sort(byName) }));
      if (none.length) groups.push({ h: emptyLabel, cards: none.sort(byName) });
      return groups;
    };
    switch (state.sort) {
      case "name": return [{ h: null, cards: list.sort((a, b) => byName(a, b) * dir) }];
      case "energy": return groupBy((c) => c.e ?? null, (k) => `Energija ${k}`, "Bez energije (legende, rune, bojna polja…)");
      case "might": return groupBy((c) => c.m ?? null, (k) => `Might ${k}`, "Bez Might-a (spelovi, oprema, rune…)");
      case "rar": return groupBy((c) => RAR_RANK[c.rar] ?? null, (k) => Object.keys(RAR_RANK).find((r) => RAR_RANK[r] === k), "Bez retkosti");
      case "qty": return [{ h: null, cards: list.sort((a, b) => ((COLL[a.code] || 0) - (COLL[b.code] || 0)) * dir || byName(a, b)) }];
      case "price": {
        const U = unitPrices(), pv = (c) => U.get(c.code)?.v;
        const has = list.filter((c) => pv(c) != null).sort((a, b) => (pv(a) - pv(b)) * dir || byName(a, b));
        const none = list.filter((c) => pv(c) == null).sort(byName);
        return [{ h: null, cards: has }, ...(none.length ? [{ h: "Bez cene na TCGplayer-u", cards: none }] : [])];
      }
      case "deck": {
        // karta iz više špilova (npr. Origins karte) pojavi se u svakom od njih
        const D = deckMap(), groups = PRECONS.map((d) => ({ h: d.product, cards: [] })), rest = [];
        for (const c of list) { const ix = D.get(c.code); if (ix) ix.forEach((i) => groups[i].cards.push(c)); else rest.push(c); }
        const out = groups.filter((g) => g.cards.length);
        for (const g of out) g.cards.sort((a, b) => (a.e ?? 99) - (b.e ?? 99) || byName(a, b));
        if (rest.length) out.push({ h: "Iz boostera i ostalo", cards: rest.sort(bySet) });
        return out;
      }
      default: return [{ h: null, cards: list.sort((a, b) => bySet(a, b) * dir) }];
    }
  }
  function syncSortUI() {
    const b = $("#sort-dir"); if (!b) return;
    b.hidden = state.sort === "deck"; // špilovi idu redom kojim su kupljeni
    // Umesto znakova ↑/↓ (delovali su nezgrapno, korisnik 8. 11. 2026) ide tanka strelica koja se
    // obrne kad je redosled opadajući; kod reda po imenu ostaju slova A-Ž / Ž-A.
    b.innerHTML = state.sort === "name"
      ? `<span class="sort-slova">${state.desc ? "Ž-A" : "A-Ž"}</span>`
      : `<svg class="sort-chev" viewBox="0 0 11 7" aria-hidden="true"><path d="M1 5.7l4.5-4.4L10 5.7"/></svg>`;
    b.classList.toggle("dole", !!state.desc && state.sort !== "name");
    b.title = (state.desc ? "Od najvećeg ka najmanjem" : "Od najmanjeg ka najvećem") + " - klikni za obrnuto";
    b.setAttribute("aria-label", b.title);
  }
  function renderColl() {
    if (!sortAvail(state.sort)) { state.sort = "set"; state.desc = false; }
    const types = [...new Set(DB.map((c) => c.type).filter(Boolean))].sort();
    const sets = [...new Map(DB.map((c) => [c.set, c.setl])).entries()].filter((x) => x[0]).sort();
    const totalCards = Object.values(COLL).reduce((a, n) => a + (Number(n) || 0), 0);
    const uniqueCards = Object.values(COLL).filter((n) => Number(n) > 0).length;
    $("#app").innerHTML = `<div class="collection-page">
      <section class="panel collection-summary">
        <div><h2>Moja kolekcija</h2><p class="hint">Pregled karata koje poseduješ. Ovde menjaš broj primeraka; nove karte dodaješ u posebnoj kartici.</p></div>
        <div class="collection-counts"><div><strong>${totalCards}</strong><span>ukupno karata</span></div><div><strong>${uniqueCards}</strong><span>različitih karata</span></div></div>
      </section>
      <div class="coll">
        <div class="rail">
          <div><label class="label" for="q">Pretraga</label><input id="q" type="search" placeholder="ime, tag ili kod (OGN-042)" value="${esc(state.q)}"></div>
          <label class="toggle"><input id="mine" type="checkbox" ${state.mine ? "checked" : ""}> Samo moje karte</label>
          <div><span class="label">Domen</span><div class="chips">${DOMAINS.map((d) => `<button class="chip" data-dom="${d}" aria-pressed="${state.dom.has(d)}"><i class="dot" style="background:${DCOL[d]}"></i>${d}</button>`).join("")}</div></div>
          <div><label class="label" for="type">Tip</label><select id="type"><option value="">Svi tipovi</option>${types.map((t) => `<option ${t === state.type ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></div>
          <div><label class="label" for="set">Set</label><select id="set"><option value="">Svi setovi</option>${sets.map(([k, l]) => `<option value="${esc(k)}" ${k === state.set ? "selected" : ""}>${esc(l || k)} (${esc(k)})</option>`).join("")}</select></div>
          <div><label class="label" for="sort">Ređaj po</label><div class="sort-row"><select id="sort">${Object.entries(SORTS).filter(([k]) => sortAvail(k)).map(([k, o]) => `<option value="${k}" ${k === state.sort ? "selected" : ""}>${o.n}</option>`).join("")}</select><button type="button" class="btn sort-dir" id="sort-dir"></button></div></div>
        </div>
        <div class="coll-main"><div class="collection-list-head"><h2>Karte u tvojoj kolekciji</h2><span class="hint">Broj primeraka menjaš pomoću − / +</span></div><div id="grid" class="grid"></div><div class="more" id="more"></div></div>
      </div></div>`;
    renderGrid();
  }
  /* ============ „Uvezi spisak“ (od 1.7.0): ceo špil ili kesica odjednom ============ */
  // Jedna karta u redu: broj ispred ili iza (3 Jinx - Rebel, 3x …, OGN-042 x3, 6 Fury Rune), bez broja = 1.
  // Karta se traži po kodu (OGN-042, ogn-42, VEN-034/166, UNL-R03a) ili po imenu (tolerantno: zarez ili crta,
  // apostrofi, jedno slovo greške). Prazni redovi, komentari (# //) i naslovi („Main Deck:“) se preskaču.
  let IMPORT = null, LAST_IMPORT = null; // IMPORT = { rows: [{ c, q }], bad: [red] }; LAST_IMPORT = { kod: broj } za „Poništi uvoz“
  const CODE_RE = /^([a-z]{2,4})[-\s]?([a-z]{0,2}\d{1,3}[a-z]?)(?:\/\d+)?$/i;
  function oneEdit(a, b) { // tačno ili najviše jedno slovo razlike (zamena, višak ili manjak)
    if (Math.abs(a.length - b.length) > 1) return false;
    let i = 0, j = 0, e = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) { i++; j++; continue; }
      if (++e > 1) return false;
      if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
    }
    return e + (a.length - i) + (b.length - j) <= 1;
  }
  function findByCode(t) {
    const m = t.trim().match(CODE_RE); if (!m) return null;
    const num = m[2].replace(/^([a-z]{0,2})(\d+)/i, (all, p, d) => p + (p ? d : d.padStart(3, "0")));
    return BY.get(baseCode(`${m[1]}-${num}`)) || null;
  }
  function findByName(t) {
    const k = nameKey(t); if (!k) return null;
    if (BYNAME.has(k)) return BYNAME.get(k);
    const ck = k.replace(/\s+/g, "");
    const same = DB.find((c) => nameKey(c.name).replace(/\s+/g, "") === ck); if (same) return same;
    // dvostrane karte (tokeni „Shadow Clone // Tentacle“) i po imenu jedne strane
    const side = DB.find((c) => c.name.includes("//") && c.name.split("//").some((p) => nameKey(p) === k)); if (side) return side;
    if (ck.length < 6) return null;
    const near = DB.filter((c) => oneEdit(nameKey(c.name).replace(/\s+/g, ""), ck));
    return near.length === 1 ? near[0] : null; // dve slične karte = nesigurno, bolje javiti
  }
  function parseImport(text) {
    const sum = new Map(), bad = [];
    for (const raw of String(text).split(/\r?\n/)) {
      let line = raw.replace(/\s+/g, " ").trim();
      if (!line || /^(#|\/\/)/.test(line) || /:$/.test(line)) continue;
      let q = 1, m;
      if ((m = line.match(/^(\d{1,3})\s*[x×]?\s+(.+)$/i))) { q = +m[1]; line = m[2]; }
      else if ((m = line.match(/^(.+?)\s+[x×]\s*(\d{1,3})$/i) || line.match(/^(.+?)\s+(\d{1,3})\s*[x×]$/i))) { q = +m[2]; line = m[1]; }
      // kod u zagradi uz ime: „Jinx - Rebel (OGN-202)“
      const inner = line.match(/[([]\s*([a-z]{2,4}[-\s]?[a-z]{0,2}\d{1,3}[a-z]?(?:\/\d+)?)\s*[)\]]/i);
      const c = (inner && findByCode(inner[1])) || findByCode(line) || findByName(line.replace(/[([][^)\]]*[)\]]/g, " "));
      if (!c || q < 1) { bad.push(raw.trim()); continue; }
      sum.set(c.code, { c, q: Math.min(999, (sum.get(c.code)?.q || 0) + q) });
    }
    return { rows: [...sum.values()], bad };
  }
  function importHTML() {
    if (!IMPORT) return "";
    const { rows, bad } = IMPORT;
    const total = rows.reduce((a, r) => a + r.q, 0);
    return `<div class="imp-sum">Prepoznato: <b>${total}</b> ${kartaWord(total)} (${rows.length} različitih)${bad.length ? ` · <span class="imp-badn">${bad.length} ${bad.length === 1 ? "red nije prepoznat" : "redova nije prepoznato"}</span>` : ""}</div>
      ${bad.length ? `<div class="imp-bad"><b>Nisam prepoznao:</b><ul>${bad.map((l) => `<li>${esc(l)}</li>`).join("")}</ul><span class="hint">Ispravi ime ili kod u spisku pa ponovo klikni „Proveri spisak“. Ostale karte mogu da se dodaju i bez ovih.</span></div>` : ""}
      ${rows.length ? `<div class="add-list">${rows.map(({ c, q }) => `<div class="add-row imp-row">
        <div class="add-card-img">${c.img ? `<img loading="lazy" src="${esc(c.img)}" alt="">` : ""}</div>
        <div class="add-card-name"><b>${esc(c.name)}</b><span>${esc(c.setl || c.set || "")} · ${esc((c.pc || c.code).toUpperCase())}</span><small>Imaš ${COLL[c.code] || 0} → posle uvoza <strong>${(COLL[c.code] || 0) + q}</strong></small></div>
        <span class="imp-q">+${q}</span>
        <button class="btn ghost" type="button" data-open="${esc(c.code)}">Pogledaj</button>
      </div>`).join("")}</div>
      <div class="row"><button class="btn primary" type="button" id="imp-add">Dodaj sve u kolekciju (${total})</button><button class="btn" type="button" id="imp-cancel">Odustani</button></div>` : ""}`;
  }
  function renderAddPage() {
    const sets = [...new Map(DB.map((c) => [c.set, c.setl])).entries()].filter((x) => x[0]).sort();
    $("#app").innerHTML = `<div class="add-page">
      <section class="panel">
        <div><h2>Dodaj karte u kolekciju</h2><p class="hint">Pretraži bazu, unesi koliko primeraka si izvukao iz boostera i dodaj ih. Količina se sabira sa onim što već imaš.</p></div>
        <div class="booster-tools">
          <label><span class="label">Pretraga karata</span><input id="add-q" type="search" placeholder="Naziv karte, tag ili kod (OGN-042)" value="${esc(state.addQ)}"></label>
          <label><span class="label">Izdanje</span><select id="add-set"><option value="">Sva izdanja</option>${sets.map(([k, l]) => `<option value="${esc(k)}" ${k === state.addSet ? "selected" : ""}>${esc(l || k)} (${esc(k)})</option>`).join("")}</select></label>
        </div>
        <div id="add-results" class="add-results"></div>
      </section>
      <section class="panel import-panel">
        <div><h2>Uvezi spisak</h2><p class="hint">Za ceo špil, bundle ili kesicu odjednom: nalepi spisak (npr. sa sajta sa špilovima) ili ga ukucaj, jedna karta u redu. Broj može ispred ili iza karte, a karta se piše imenom ili kodom: <code>3 Jinx - Rebel</code>, <code>OGN-042 x3</code>, <code>6 Fury Rune</code>. Bez broja se računa 1. Prazni redovi i naslovi kao „Main Deck:“ se preskaču.</p></div>
        <textarea id="imp-text" class="imp-text" spellcheck="false" placeholder="6 Fury Rune&#10;6 Calm Rune&#10;OGN-042 x3&#10;2 Jinx - Rebel">${esc(state.impText)}</textarea>
        <div class="row"><button class="btn" type="button" id="imp-check">Proveri spisak</button><span class="hint" id="imp-msg"></span></div>
        <div id="imp-preview" class="imp-preview">${importHTML()}</div>
      </section>
    </div>`;
    renderAddResults();
  }
  function renderAddResults() {
    const host = $("#add-results"); if (!host) return;
    const rawQ = norm(state.addQ);
    const q = SEARCH_ALIASES[rawQ] || rawQ;
    const qCompact = compactNorm(q);
    const list = DB.filter((c) => {
      if (state.addSet && c.set !== state.addSet) return false;
      if (!q) return true;
      const hay = norm(c.name + " " + c.tags.join(" ") + " " + (c.pc || "") + " " + c.code + " " + c.set);
      const compactHay = compactNorm(c.name + " " + c.tags.join(" ") + " " + (c.pc || "") + " " + c.code + " " + c.set);
      // Tolerantna pretraga: apostrofi i kose crte ne smetaju (Ornns Forge, Mech Buff).
      if (hay.includes(q) || compactHay.includes(qCompact)) return true;
      // Jedno slovo greške u kratkom nazivu (npr. Marau umesto Marai) i dalje pronađe kartu.
      const target = compactNorm(c.name);
      if (qCompact.length >= 5 && Math.abs(target.length - qCompact.length) <= 1) {
        let i = 0, j = 0, edits = 0;
        while (i < target.length && j < qCompact.length) {
          if (target[i] === qCompact[j]) { i++; j++; continue; }
          edits++; if (edits > 1) break;
          if (target.length > qCompact.length) i++; else if (qCompact.length > target.length) j++; else { i++; j++; }
        }
        edits += (target.length - i) + (qCompact.length - j);
        if (edits <= 1) return true;
      }
      return false;
    }).sort((a, b) => a.name.localeCompare(b.name) || a.code.localeCompare(b.code));
    const shown = list.slice(0, state.addLimit);
    host.innerHTML = shown.length ? `<div class="add-list">${shown.map((c) => `<div class="add-row" data-add-row="${esc(c.code)}">
      <div class="add-card-img">${c.img ? `<img loading="lazy" src="${esc(c.img)}" alt="">` : ""}</div>
      <div class="add-card-name"><b>${esc(c.name)}</b><span>${esc(c.setl || c.set || "Nepoznato izdanje")} · ${esc((c.pc || c.code).toUpperCase())}</span><small>Trenutno imaš: <strong>${COLL[c.code] || 0}</strong></small></div>
      <label class="add-qty"><span class="label">Dodaj</span><input type="number" min="1" max="99" value="1" data-add-qty="${esc(c.code)}" aria-label="Broj primeraka za ${esc(c.name)}"></label>
      <button class="btn primary" type="button" data-add-card="${esc(c.code)}">Dodaj</button>
    </div>`).join("")}</div>${list.length > state.addLimit ? `<button class="btn" id="add-more">Prikaži još (${list.length - state.addLimit})</button>` : `<span class="hint">Prikazano ${shown.length} od ${list.length} karata.</span>`}` : `<p class="hint">Nema karata koje odgovaraju pretrazi.</p>`;
  }
  function renderGrid() {
    const grid = $("#grid"); if (!grid) return;
    syncSortUI();
    if (state.sort === "price" && !PRICES) {
      grid.innerHTML = '<p class="hint">Učitavam cene…</p>'; $("#more").innerHTML = "";
      loadPrices().then(() => renderGrid(), () => { if ($("#grid")) $("#grid").innerHTML = '<p class="hint">Cene trenutno nisu dostupne, pa karte ne mogu da se poređaju po ceni.</p>'; });
      return;
    }
    const groups = sortedGroups(filtered());
    const total = groups.reduce((a, g) => a + g.cards.length, 0);
    const U = state.sort === "price" ? unitPrices() : null;
    let left = state.limit, html = "";
    for (const g of groups) {
      if (left <= 0) break;
      if (g.h) html += `<div class="grid-h"><span class="label">${esc(g.h)} · ${g.cards.length} ${kartaWord(g.cards.length)}</span></div>`;
      html += g.cards.slice(0, left).map((c) => tileHTML(c, { ctl: true, cls: COLL[c.code] > 0 ? "" : "unowned", price: U ? U.get(c.code)?.v : null })).join("");
      left -= g.cards.length;
    }
    grid.innerHTML = html || `<p class="hint">Nema karata za ovaj filter.</p>`;
    $("#more").innerHTML = total > state.limit ? `<button class="btn" id="morebtn">Prikaži još (${total - state.limit})</button>` : `<span class="hint">${total} ${kartaWord(total)}</span>`;
  }
  function renderBackup() {
    $("#app").innerHTML = `<div class="backup">
      <div class="panel"><h2>Automatska rezervna kopija</h2>
        ${SERVER ? `<p class="hint">Kolekcija se posle svake izmene sama upisuje u <code>${esc(saveFile)}</code>, uz snimak stanja za svaki dan (poslednjih 60 dana). Pri otvaranju aplikacija čita kolekciju odatle. Pored nje je i <code>riftbound-kolekcija.csv</code> za Excel (ime, set, retkost, broj primeraka i cena).</p>` : ""}
        <div class="row">${SERVER ? '<button class="btn" id="open-save">Otvori folder save</button>' : ""}<span class="hint" id="save-status">${esc(saveStateMessage)}</span></div>
      </div>
      <div class="panel"><h2>Ručna rezervna kopija</h2>
        <p class="hint">Ovo je dodatna mogućnost za ručni izvoz, kopiranje ili vraćanje kolekcije. CSV fajl se otvara u Excel-u; i iz njega može da se vrati kolekcija („Učitaj fajl“, pa „Učitaj iz teksta“).</p>
        <textarea id="bk" spellcheck="false">${esc(JSON.stringify(COLL))}</textarea>
        <div class="row"><button class="btn primary" id="bkfile">Sačuvaj kao fajl</button><button class="btn primary" id="bkcsv">Sačuvaj kao CSV (Excel)</button><button class="btn" id="bkcopy">Kopiraj</button><button class="btn" id="bkpick">Učitaj fajl…</button><button class="btn" id="bkload">Učitaj iz teksta</button><input type="file" id="bkfilein" accept=".csv,.json,.txt" hidden><span class="hint" id="bkmsg"></span></div>
      </div>
      ${NOSEED ? `<div class="panel"><h2>Baza karata</h2>
        <p class="hint">Karte i slike stižu sa riftcodex.com; ${WEB ? `cene su TCGplayer cene od poslednje objave sajta${PRICES?.t ? ` (${new Date(PRICES.t * 1000).toLocaleDateString("sr-RS")})` : ""}` : "cene su sveže TCGplayer cene (preuzimaju se pri pokretanju)"}.</p>
        <div class="row"><button class="btn" id="refresh">Osveži bazu karata</button><span class="hint" id="rsmsg"></span></div>
      </div>` : `<div class="panel"><h2>Osnovni špilovi</h2>
        <p class="hint">Kolekcija je napunjena iz: ${PRECONS.map((p) => esc(p.product)).join(", ")}.</p>
        ${UNRESOLVED.length ? `<p class="err">Nisu pronađene u bazi: ${UNRESOLVED.map(esc).join(", ")}</p>` : ""}
        <div class="row"><button class="btn" id="reseed">Vrati kolekciju na osnovne špilove</button><button class="btn" id="refresh">Osveži bazu karata</button><span class="hint" id="rsmsg"></span></div>
      </div>`}</div>`;
  }
  /* ============ kolekcionar: vrednost kolekcije i kompletiranje setova ============ */
  // Glavni setovi redom izlaska. Promo karte (OPP, PR, JDG) nemaju zaokružen spisak, pa se ne prate kao setovi.
  // RAD (Radiance, okt. 2026) riftcodex nema - stiže iz dopune sa TCGplayer-a, pa ga ima samo kad su cene učitane.
  const MAIN_SETS = ["OGN", "OGS", "SFD", "UNL", "VEN", "RAD"];
  const RAR_ORDER = ["Common", "Uncommon", "Rare", "Epic"];
  // Spisak seta: karte sa brojem bez slova koji nije veći od ukupnog („036“ od „298“). Alt art, overnumbered
  // i signature verzije su dodatne i ne ulaze u spisak. Imena se ne ponavljaju između glavnih setova,
  // pa je karta „u kolekciji“ kad imaš bilo koje njeno izdanje (kolekcija pamti karte po imenu).
  function setLists() {
    const out = new Map(MAIN_SETS.map((s) => [s, new Map()]));
    for (const c of ALL) {
      const list = out.get(c.set), p = String(c.rid).toLowerCase().split("-");
      if (!list || c.alt || p.length < 3 || !/^\d+$/.test(p[1]) || +p[1] > +p[2] || list.has(p[1])) continue;
      const canon = BY.get(c.code); if (!canon) continue;
      list.set(p[1], { num: p[1], c: canon, print: c, rar: c.rar });
    }
    return out;
  }
  // Cena karte = najniža TCGplayer cena među njenim običnim (ne alt) izdanjima: tržišna, pa najniža ponuda,
  // pa foil ako obične nema. Karte iz gotovih špilova i boostera su obično najjeftinije izdanje.
  let UNIT = null; // kod karte → { v: cena po primerku, pr: izdanje po kome je cena } (samo karte koje imaju cenu)
  const priceOf = (pid) => {
    const p = pid && PRICES && PRICES.cene[String(pid)]; if (!p) return null;
    const v = (x) => (x ? x.m ?? x.l ?? null : null);
    return v(p.n) ?? v(p.f);
  };
  function unitPrices() {
    if (UNIT) return UNIT;
    UNIT = new Map();
    for (const c of ALL) {
      if (c.alt) continue;
      const canon = BY.get(c.code); if (!canon) continue;
      const v = priceOf(c.tp || (PRICES.kod || {})[c.code]); if (v == null) continue;
      const prev = UNIT.get(canon.code); if (!prev || v < prev.v) UNIT.set(canon.code, { v, pr: c });
    }
    return UNIT;
  }
  function collectionValue(lists) {
    const U = unitPrices(), home = new Map();
    for (const s of MAIN_SETS) for (const x of lists.get(s).values()) if (!home.has(x.c.code)) home.set(x.c.code, s);
    let total = 0, priced = 0, unpriced = 0;
    const bySet = new Map(), rows = [];
    for (const [code, q] of Object.entries(COLL)) {
      const c = BY.get(code); if (!c || !(q > 0)) continue;
      const u = U.get(c.code);
      if (!u) { unpriced += q; continue; }
      const v = u.v;
      priced += q; total += v * q;
      const s = home.get(c.code) || "other";
      bySet.set(s, (bySet.get(s) || 0) + v * q);
      rows.push({ c, q, v, pr: u.pr });
    }
    rows.sort((a, b) => b.v - a.v || b.q - a.q);
    return { total, priced, unpriced, bySet, top: rows.slice(0, 10) };
  }
  function valueHTML(lists, labels) {
    if (!SERVER && !WEB) return `<p class="hint">Vrednost se računa iz TCGplayer cena, koje stižu preko servera aplikacije. Otvori aplikaciju prečicom na desktopu.</p>`;
    if (!PRICES) return `<p class="hint">${pricesErr ? "Cene trenutno nisu dostupne (nema veze sa TCGplayer-om). Pokušaj ponovo kasnije." : "Učitavam cene…"}</p>`;
    const v = collectionValue(lists);
    const sets = [...v.bySet].sort((a, b) => b[1] - a[1]);
    const max = Math.max(...sets.map((x) => x[1]), 0.01);
    const when = new Date(PRICES.t * 1000).toLocaleString("sr-RS", { day: "numeric", month: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit" });
    return `<div class="collection-counts cv-counts">
        <div><strong>${usd(v.total)}</strong><span>procenjena vrednost</span></div>
        <div><strong>${v.priced}</strong><span>karata sa cenom</span></div>
        <div><strong>${v.unpriced}</strong><span>karata bez cene</span></div>
      </div>
      <div class="cv-cols">
        <div class="cv-sets"><span class="label">Vrednost po setu</span>
          ${sets.map(([s, val]) => `<div class="cv-set"><span class="cv-set-n">${esc(s === "other" ? "Ostalo (promo, tokeni)" : labels.get(s) || s)}</span><span class="cv-bar"><i style="width:${(val / max * 100).toFixed(1)}%"></i></span><b>${usd(val)}</b></div>`).join("")}
        </div>
        <div class="cv-top"><span class="label">Najvrednije karte koje imaš</span>
          <ol class="top-cards">${v.top.map((x) => `<li><button type="button" class="tc" data-open="${esc(x.c.code)}">
            <span class="tc-img">${x.c.img ? `<img loading="lazy" src="${esc(x.c.img)}" alt="">` : ""}</span>
            <span class="tc-n"><b>${esc(x.c.name)}</b><small>${esc(x.pr.setl || x.pr.set)} · ${esc(x.pr.rar || "")}${x.q > 1 ? ` · imaš ${x.q}` : ""}</small></span>
            <span class="tc-v">${usd(x.v)}${x.q > 1 ? `<small>ukupno ${usd(x.v * x.q)}</small>` : ""}</span></button></li>`).join("")}</ol>
        </div>
      </div>
      <p class="hint">Cene: TCGplayer, ${PRICES.staro ? "stare cene (nema interneta), " : ""}${esc(when)}. Svaka karta se računa po najjeftinijem običnom izdanju; foil, Showcase i alt art verzije se ne računaju posebno. Ovo je procena u dolarima, ne cena za koju bi karte prodao.</p>`;
  }
  function renderCollector() {
    const lists = setLists();
    const labels = new Map(ALL.map((c) => [c.set, c.setl]));
    const own = (x) => COLL[x.c.code] > 0;
    const prog = MAIN_SETS.filter((s) => lists.get(s).size).map((s) => {
      const items = [...lists.get(s).values()].sort((a, b) => +a.num - +b.num);
      const rar = RAR_ORDER.map((r) => { const it = items.filter((x) => x.rar === r); return { r, n: it.length, have: it.filter(own).length }; }).filter((x) => x.n);
      return { s, label: labels.get(s) || s, items, have: items.filter(own).length, rar };
    });
    if (!prog.some((p) => p.s === state.cset)) state.cset = (prog.find((p) => p.have) || prog[0] || {}).s || "";
    const sel = prog.find((p) => p.s === state.cset);
    const U = PRICES ? unitPrices() : new Map();
    let miss = sel ? sel.items.filter((x) => !own(x)) : [];
    const price = (x) => U.get(x.c.code)?.v;
    const missCost = miss.reduce((a, x) => a + (price(x) || 0), 0), missNoPrice = miss.filter((x) => !U.has(x.c.code)).length;
    if (state.crar) miss = miss.filter((x) => x.rar === state.crar);
    if (state.csort !== "num") {
      const dir = state.csort === "cheap" ? 1 : -1;
      miss.sort((a, b) => { const pa = price(a), pb = price(b); if (pa == null) return 1; if (pb == null) return -1; return (pa - pb) * dir || +a.num - +b.num; });
    }
    const pct = (a, b) => (b ? Math.floor(a / b * 100) : 0);
    $("#app").innerHTML = `<div class="collector">
      <section class="panel"><div><h2>Vrednost kolekcije</h2><p class="hint">Koliko vredi sve što imaš, po trenutnim cenama na tržištu.</p></div>${valueHTML(lists, labels)}</section>
      <section class="panel">
        <div><h2>Kompletiranje setova</h2><p class="hint">Koliko različitih karata iz svakog seta imaš. Broje se karte sa redovnim brojem u setu; alt art i posebne verzije su dodatne. Izaberi set da vidiš šta ti fali.</p></div>
        <div class="set-cards">${prog.map((p) => `<button type="button" class="set-card ${p.s === state.cset ? "active" : ""}" data-cset="${p.s}">
          <span class="sc-top"><b>${esc(p.label)}</b><span class="sc-code">${p.s}</span></span>
          <span class="sc-num"><strong>${p.have}</strong> / ${p.items.length}<em>${pct(p.have, p.items.length)}%</em></span>
          <span class="cv-bar"><i style="width:${pct(p.have, p.items.length)}%"></i></span>
          <span class="sc-rar">${p.rar.map((r) => `<span title="${r.r}: imaš ${r.have} od ${r.n}">${r.r[0]} ${r.have}/${r.n}</span>`).join("")}</span>
        </button>`).join("")}</div>
        ${sel ? `<div class="miss-head">
          <div><h3>Fali ti iz seta ${esc(sel.label)}: ${sel.items.length - sel.have} ${kartaWord(sel.items.length - sel.have)}</h3>
            ${PRICES ? `<p class="hint">Da dopuniš ceo set, po jedan primerak: oko <b>${usd(missCost)}</b>${missNoPrice ? ` (${missNoPrice} bez cene nisu uračunate)` : ""}.</p>` : ""}</div>
          <div class="miss-tools">
            <label><span class="label">Retkost</span><select id="c-rar" class="pager-sel"><option value="">Sve</option>${sel.rar.map((r) => `<option ${r.r === state.crar ? "selected" : ""}>${r.r}</option>`).join("")}</select></label>
            <label><span class="label">Redosled</span><select id="c-sort" class="pager-sel">${[["num", "Po broju u setu"], ["cheap", "Najjeftinije prvo"], ["dear", "Najskuplje prvo"]].map(([k, l]) => `<option value="${k}" ${k === state.csort ? "selected" : ""} ${k !== "num" && !PRICES ? "disabled" : ""}>${l}</option>`).join("")}</select></label>
          </div></div>
        <div class="fan miss-grid">${miss.slice(0, state.climit).map((x) => `<div class="suggest-card">${tileHTML(x.print)}
          <span class="miss-meta">#${x.num} · ${esc(x.rar || "")}${U.has(x.c.code) ? ` · <b>${usd(price(x))}</b>` : ""}</span>
          <button class="btn" type="button" data-find-card="${esc(x.c.name)}">Pronađi za dodavanje</button></div>`).join("") || `<p class="hint">${state.crar ? "Imaš sve karte ove retkosti." : "Imaš ceo set!"}</p>`}</div>
        ${miss.length > state.climit ? `<div class="more"><button class="btn" id="c-more">Prikaži još (${miss.length - state.climit})</button></div>` : ""}` : ""}
      </section></div>`;
    if ((SERVER || WEB) && !PRICES && !pricesErr) loadPrices().then(() => { if (state.tab === "kolekcionar") renderCollector(); }).catch(() => { if (state.tab === "kolekcionar") renderCollector(); });
  }

  /* ============ albumi: gde koja karta ide u albume sa po 9 mesta na strani (od 0.32) ============ */
  // Korisnik (5. 12. 2026): dva albuma, svaki 396 mesta = 44 strane po 9 karata (3×3). Karte idu redom: set po
  // redu izlaska (MAIN_SETS, pa promo i ostali), u setu po broju; tokeni, rune i posebni brojevi (T01, R04, SP4)
  // posle redovnih. Kao u pravom albumu: prva strana je desno, pa dalje po dve (2-3, 4-5…), poslednja levo.
  // Podešavanja (localStorage rb-albumi): m = "jedna" (po jedan primerak svake karte) ili "sve" (svi primerci),
  // rez = setovi sa mestom i za karte koje fale, nova = svaki set počinje na novoj strani.
  // Broj albuma bira korisnik (rb-albumi.n; 5. 12. 2026 naručio treći) - svi su iste veličine.
  const ALB = { get n() { return albPref.n; }, strana: 44, mesta: 9 };
  const K_ALB = "rb-albumi";
  // v: 2 (11. 12. 2026) - sačuvan izbor iz ranije verzije prelazi jednom na „do 3 primerka“ (tako korisnik slaže albume)
  const albPref = Object.assign({ m: "do3", rez: [], nova: true, n: 3 }, store.get(K_ALB) || {});
  if (albPref.v !== 2) { albPref.m = "do3"; albPref.v = 2; }
  const saveAlb = () => store.set(K_ALB, albPref);
  Object.assign(state, { alb: 0, spread: 0, albQ: "", albView: "album", albHi: -1 });
  let ALB_L = null; // poslednji raspored (za pretragu i skok na kartu)
  const setRank = (s) => { const i = MAIN_SETS.indexOf(s); return i < 0 ? 100 : i; };
  const cmpSet = (a, b) => setRank(a) - setRank(b) || a.localeCompare(b);
  function codeKey(code) {
    const [s, n = ""] = String(code).split("-"), m = n.match(/^([a-z]*)(\d+)([a-z]*)$/) || [n, n, "0", ""];
    return { s: s.toUpperCase(), pre: m[1], num: +m[2] || 0, suf: m[3] };
  }
  const cmpCode = (a, b) => cmpSet(a.s, b.s) || (a.pre ? 1 : 0) - (b.pre ? 1 : 0) || a.pre.localeCompare(b.pre) || a.num - b.num || a.suf.localeCompare(b.suf);
  function albumLayout() {
    const lists = setLists();
    const rez = albPref.rez.filter((s) => lists.get(s) && lists.get(s).size);
    const rezCodes = new Set();
    for (const s of rez) for (const x of lists.get(s).values()) rezCodes.add(x.c.code);
    const own = new Map(); let unknown = 0; // set → karte koje imaš (bez onih koje već imaju rezervisano mesto)
    for (const [code, q] of Object.entries(COLL)) {
      if (!(q > 0)) continue;
      const c = BY.get(code); if (!c) { unknown += q; continue; }
      if (rezCodes.has(c.code)) continue;
      const k = codeKey(c.code); if (!own.has(k.s)) own.set(k.s, []);
      own.get(k.s).push({ c, q, k });
    }
    const entries = []; let extra = 0; // extra = primerci koji ne idu u albume (preko 1 ili 3)
    const add = (c, print, q, s, first) => {
      const n = q > 0 ? (albPref.m === "sve" ? q : albPref.m === "do3" ? Math.min(3, q) : 1) : 1;
      if (q > n) extra += q - n;
      for (let i = 0; i < n; i++) entries.push({ c, print, q, miss: !(q > 0), s, nova: first && i === 0 });
    };
    for (const s of [...new Set([...rez, ...own.keys()])].sort(cmpSet)) {
      let first = true;
      if (rez.includes(s)) for (const x of [...lists.get(s).values()].sort((a, b) => +a.num - +b.num)) { add(x.c, x.print, COLL[x.c.code] || 0, s, first); first = false; }
      for (const o of (own.get(s) || []).sort((a, b) => cmpCode(a.k, b.k))) { add(o.c, null, o.q, s, first); first = false; }
    }
    const pages = []; let cur = null;
    entries.forEach((e, g) => {
      if (!cur || cur.length === ALB.mesta || (e.nova && albPref.nova && cur.length)) { cur = []; pages.push(cur); }
      e.g = g; e.page = pages.length - 1; e.slot = cur.length; cur.push(e);
    });
    const cap = ALB.n * ALB.strana;
    return { pages, entries, cap, extra, rezSets: MAIN_SETS.filter((s) => lists.get(s) && lists.get(s).size).map((s) => [s, lists.get(s).size]), unknown,
      cards: entries.filter((e) => !e.miss).length, miss: entries.filter((e) => e.miss).length,
      over: entries.filter((e) => e.page >= cap).length, overPages: Math.max(0, pages.length - cap) };
  }
  const straneWord = (n) => (n % 10 === 1 && n % 100 !== 11 ? "strana" : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? "strane" : "strana");
  const albName = (a) => (a < ALB.n ? `Album ${a + 1}` : "Ne staje");
  const albPagesOf = (L, a) => (a < ALB.n ? ALB.strana : L.overPages);
  const albPage = (L, a, p) => L.pages[a * ALB.strana + p] || [];
  const spreadOf = (p) => Math.floor((p + 1) / 2);              // strana 0 je sama desno, pa 1-2, 3-4…
  const mestoTxt = (i) => `${Math.floor(i / 3) + 1}. red, ${["levo", "u sredini", "desno"][i % 3]}`;
  const where = (e) => `${albName(Math.floor(e.page / ALB.strana))}, strana ${e.page % ALB.strana + 1}, mesto ${e.slot + 1} (${mestoTxt(e.slot)})`;
  function slotHTML(e) {
    if (!e) return '<div class="slot empty" aria-hidden="true"></div>';
    const pic = e.print || e.c, land = isBF(pic) || pic.or === "landscape";
    return `<div class="slot ${e.miss ? "miss" : ""} ${land ? "land" : ""} ${e.g === state.albHi ? "hi" : ""}" data-open="${esc(e.c.code)}" data-g="${e.g}" title="${esc(e.c.name)} · ${esc(pic.code.toUpperCase())}${e.miss ? " - nemaš je, mesto čeka" : ""}">
      ${pic.img ? `<img loading="lazy" src="${esc(pic.img)}" alt="" onerror="this.remove()">` : ""}<span class="slot-ph">${esc(e.c.name)}</span>
      <span class="slot-no">${esc(pic.code.toUpperCase())}</span>${!e.miss && albPref.m === "jedna" && e.q > 1 ? `<span class="slot-q">${e.q}×</span>` : ""}${e.miss ? '<span class="slot-miss">fali</span>' : ""}
    </div>`;
  }
  function pageHTML(L, a, p) {
    const P = albPagesOf(L, a);
    if (p < 0 || p >= P) return `<div class="alb-page cover"><span class="hint">${p < 0 ? "Unutrašnja strana prednje korice" : "Unutrašnja strana zadnje korice"}</span></div>`;
    const list = albPage(L, a, p), cards = list.filter((e) => !e.miss);
    const sets = [...new Set(list.map((e) => e.s))];
    const range = list.length ? `${(list[0].print || list[0].c).code.toUpperCase()} - ${(list[list.length - 1].print || list[list.length - 1].c).code.toUpperCase()}` : "prazna";
    return `<div class="alb-page"><div class="alb-page-h"><b>Strana ${p + 1}</b><span>${esc(range)}</span>${list.length ? `<em>${cards.length}/${ALB.mesta}</em>` : ""}</div>
      <div class="alb-grid">${Array.from({ length: ALB.mesta }, (_, i) => slotHTML(list[i])).join("")}</div>${sets.length > 1 ? `<span class="hint alb-sets">${sets.join(" · ")}</span>` : ""}</div>`;
  }
  // mesta (više primeraka) jedne karte: „Album 1, strana 5, mesta 3-5“ ili kratko „A1 · str. 5 · m. 3-5“ (za štampu)
  function fmtLoc(list, kratko) {
    if (!list.length) return "";
    if (list.length === 1 && !kratko) return where(list[0]);
    const parts = [];
    for (const e of list) {
      const a = Math.floor(e.page / ALB.strana), p = e.page % ALB.strana + 1, last = parts[parts.length - 1];
      if (last && last.a === a && last.p === p) last.m.push(e.slot + 1); else parts.push({ a, p, m: [e.slot + 1] });
    }
    return parts.map((x) => {
      const m = x.m.length > 1 && x.m[x.m.length - 1] - x.m[0] === x.m.length - 1 ? `${x.m[0]}-${x.m[x.m.length - 1]}` : x.m.join(", ");
      const alb = x.a < ALB.n ? (kratko ? `A${x.a + 1}` : `Album ${x.a + 1}`) : "Ne staje";
      return kratko ? `${alb} · str. ${x.p} · m. ${m}` : `${alb}, strana ${x.p}, ${x.m.length > 1 ? "mesta" : "mesto"} ${m}`;
    }).join(kratko ? "; " : " i ");
  }
  function albSearchHTML(L) {
    const q = norm(state.albQ); if (!q) return "";
    const hits = L.entries.filter((e) => norm(`${e.c.name} ${(e.print || e.c).code} ${(e.print || e.c).code.replace("-", " ")}`).includes(q));
    if (!hits.length) return '<p class="hint">Nema te karte u albumima (proveri da li je imaš u kolekciji).</p>';
    const by = new Map();
    for (const e of hits) { if (!by.has(e.c.code)) by.set(e.c.code, []); by.get(e.c.code).push(e); }
    const rows = [...by.values()].slice(0, 12);
    return `<ul class="alb-hits">${rows.map((list) => { const e = list[0]; return `<li><button type="button" class="alb-hit" data-alb-go="${e.g}"><b>${esc(e.c.name)}</b><span>${esc((e.print || e.c).code.toUpperCase())}${e.miss ? " · nemaš je, mesto čeka" : list.length > 1 ? ` · ${list.length} primerka` : ""}</span><em>${esc(fmtLoc(list))}</em></button></li>`; }).join("")}</ul>${by.size > rows.length ? `<span class="hint">Prikazano ${rows.length} od ${by.size}.</span>` : ""}`;
  }
  function renderAlbums() {
    const L = (ALB_L = albumLayout());
    const nAlb = L.overPages ? ALB.n + 1 : ALB.n;
    state.alb = Math.min(state.alb, nAlb - 1);
    const P = albPagesOf(L, state.alb), maxS = spreadOf(P - 1);
    state.spread = Math.max(0, Math.min(state.spread, maxS));
    const used = Math.min(L.pages.length, L.cap), free = L.cap - used;
    const left = 2 * state.spread - 1, right = 2 * state.spread;
    const fill = (a, p) => albPage(L, a, p).filter((e) => !e.miss).length;
    const listView = state.albView === "spisak";
    $("#app").innerHTML = `<div class="albums">
      <section class="panel no-print">
        <div><h2>Albumi</h2><p class="hint">Kako da složiš karte u ${ALB.n === 1 ? "jedan album" : `${ALB.n} albuma`} sa po ${ALB.strana * ALB.mesta} mesta (${ALB.strana} strane po ${ALB.mesta} karata). Redom po setu i broju na karti, kao u Kolekcionaru. Kad dodaš nove karte, raspored se sam preračuna - zato je zgodno da svaki set počinje na novoj strani, pa se pomeraju samo karte iz tog seta.</p></div>
        <div class="collection-counts cv-counts">
          <div><strong>${L.cards}</strong><span>${albPref.m === "jedna" ? "različitih karata" : "primeraka"} u albumima</span></div>
          ${L.extra ? `<div><strong>${L.extra}</strong><span>primeraka van albuma (${albPref.m === "do3" ? "preko 3" : "preko 1"} od iste karte)</span></div>` : ""}
          ${L.miss ? `<div><strong>${L.miss}</strong><span>mesta čeka karte koje fale</span></div>` : ""}
          <div><strong>${used} / ${L.cap}</strong><span>zauzetih strana</span></div>
          <div><strong>${free}</strong><span>slobodnih strana (${free * ALB.mesta} mesta)</span></div>
        </div>
        ${L.over ? `<p class="alb-warn"><b>Ne staje ${L.over} ${L.over === 1 ? "mesto" : "mesta"}</b> (${L.overPages} ${straneWord(L.overPages)} posle poslednjeg albuma, vidi „Ne staje“). Da sve stane: dodaj album, izaberi „Po jedan primerak“, isključi „Svaki set na novoj strani“ ili ostavi mesta za manje setova.</p>` : ""}
        ${L.unknown ? `<p class="hint">${L.unknown} ${kartaWord(L.unknown)} iz kolekcije se još ne vidi (dopunske karte stižu sa cenama) - raspored će ih uključiti čim se učitaju.</p>` : ""}
        <div class="alb-tools">
          <label><span class="label">Broj albuma</span><select id="alb-n" class="pager-sel">${[1, 2, 3, 4, 5, 6].map((n) => `<option value="${n}" ${n === ALB.n ? "selected" : ""}>${n} (${n * ALB.strana * ALB.mesta} mesta)</option>`).join("")}</select></label>
          <label><span class="label">U albume ide</span><select id="alb-m" class="pager-sel"><option value="do3" ${albPref.m === "do3" ? "selected" : ""}>Do 3 primerka svake karte (koliko imaš)</option><option value="jedna" ${albPref.m === "jedna" ? "selected" : ""}>Po jedan primerak svake karte</option><option value="sve" ${albPref.m === "sve" ? "selected" : ""}>Svi primerci</option></select></label>
          <label class="toggle"><input id="alb-nova" type="checkbox" ${albPref.nova ? "checked" : ""}> Svaki set počinje na novoj strani</label>
          <div><span class="label">Ostavi mesta i za karte koje fale</span><div class="chips">${L.rezSets.map(([s, n]) => `<button class="chip" type="button" data-alb-rez="${s}" aria-pressed="${albPref.rez.includes(s)}" title="${n} ${kartaWord(n)} u setu">${s} <small>${n}</small></button>`).join("")}</div></div>
        </div>
      </section>
      <section class="panel">
        <div class="alb-bar no-print">
          <div class="chips">${Array.from({ length: nAlb }, (_, a) => `<button class="chip" type="button" data-alb="${a}" aria-pressed="${a === state.alb}">${albName(a)}</button>`).join("")}</div>
          <div class="chips"><button class="chip" type="button" data-alb-view="album" aria-pressed="${!listView}">Strane albuma</button><button class="chip" type="button" data-alb-view="spisak" aria-pressed="${listView}">Spisak za slaganje</button></div>
          <label class="alb-find"><span class="label">Gde je karta?</span><input id="alb-q" type="search" placeholder="ime ili kod (OGN-042)" value="${esc(state.albQ)}"></label>
        </div>
        <div id="alb-hits" class="no-print">${albSearchHTML(L)}</div>
        ${listView ? `<div class="alb-list">
            <div class="row no-print"><button class="btn" type="button" id="alb-print">Štampaj spisak</button><span class="hint">Spisak za ${albName(state.alb).toLowerCase()}, strana po strana: mesta 1-3 su gornji red, 4-6 srednji, 7-9 donji.</span></div>
            <h3 class="alb-print-h">${albName(state.alb)}</h3>
            ${Array.from({ length: P }, (_, p) => albPage(L, state.alb, p)).map((list, p) => list.length ? `<div class="alb-lp"><b>Strana ${p + 1}</b><ol>${Array.from({ length: ALB.mesta }, (_, i) => { const e = list[i]; return e ? `<li class="${e.miss ? "miss" : ""}"><code>${esc((e.print || e.c).code.toUpperCase())}</code> ${esc(e.c.name)}${e.miss ? " <em>(fali)</em>" : ""}</li>` : '<li class="prazno">prazno</li>'; }).join("")}</ol></div>` : "").join("") || '<p class="hint">Ovaj album je prazan.</p>'}
          </div>` : `<div class="alb-nav no-print">
            <button class="btn" type="button" id="alb-prev" ${state.spread ? "" : "disabled"} aria-label="Prethodne strane">‹</button>
            <span>${left < 0 ? `Strana 1` : right >= P ? `Strana ${P}` : `Strane ${left + 1}-${right + 1}`} <span class="hint">od ${P}</span></span>
            <button class="btn" type="button" id="alb-next" ${state.spread < maxS ? "" : "disabled"} aria-label="Sledeće strane">›</button>
            <span class="hint">strelice ← → na tastaturi listaju</span>
          </div>
          <div class="alb-strip no-print">${Array.from({ length: P }, (_, p) => `<button type="button" class="alb-cell ${p === left || p === right ? "on" : ""}" data-spread="${spreadOf(p)}" title="Strana ${p + 1}: ${fill(state.alb, p)} ${kartaWord(fill(state.alb, p))}" style="--f:${fill(state.alb, p) / ALB.mesta}">${p + 1}</button>`).join("")}</div>
          <div class="alb-spread">${pageHTML(L, state.alb, left)}<div class="alb-spine" aria-hidden="true"></div>${pageHTML(L, state.alb, right)}</div>`}
      </section></div>`;
  }
  function albGo(g) {
    const e = ALB_L && ALB_L.entries[g]; if (!e) return;
    state.alb = Math.floor(e.page / ALB.strana); state.spread = spreadOf(e.page % ALB.strana); state.albHi = g; state.albView = "album";
    renderAlbums();
    const el = document.querySelector(`.slot[data-g="${g}"]`); if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  /* ============ štampa predloga špila sa mestima karata u albumima (od 0.38) ============ */
  // Korisnik (11. 12. 2026): da se predlog špila odštampa i da piše na kojoj strani albuma je koja karta.
  // Karte glavnog špila idu redom kojim su u albumima (set i broj), pa se špil skuplja listanjem albuma od početka.
  function albLocMap(L) { // kod karte → njeni primerci u albumima (bez praznih mesta za karte koje fale)
    const m = new Map();
    for (const e of L.entries) if (!e.miss) { if (!m.has(e.c.code)) m.set(e.c.code, []); m.get(e.c.code).push(e); }
    return m;
  }
  function deckPrintHTML(d, locs) {
    const row = (c, q, what) => {
      const list = (locs.get(c.code) || []).slice(0, q), van = q - list.length;
      return { g: list.length ? list[0].g : 1e9, html: `<tr><td class="pd-box">☐</td><td class="pd-q">${q}</td><td><b>${esc(c.name)}</b>${what ? ` <span class="pd-what">${esc(what)}</span>` : ""}</td><td class="pd-code">${esc(c.code.toUpperCase())}</td><td class="pd-e">${c.e ?? ""}</td><td>${esc(fmtLoc(list, true))}${van > 0 ? `${list.length ? "<br>" : ""}<span class="pd-van">${list.length ? `još ${van} van albuma` : "nije u albumima"}</span>` : ""}</td></tr>` };
    };
    const head = '<tr><th></th><th>Kol.</th><th>Karta</th><th>Kod</th><th>En.</th><th>Gde je u albumima</th></tr>';
    const heroes = [row(d.leg, 1, "Legend"), ...(d.chosen ? [row(d.chosen, 1, "Chosen Champion")] : [])];
    const main = d.main.map((x) => row(x.c, x.q)).sort((a, b) => a.g - b.g);
    const runeRows = d.runes.map((r) => {
      const cards = DB.filter((c) => isRune(c) && c.dom.includes(r.d) && COLL[c.code] > 0);
      const loc = cards.map((c) => `${esc(c.name)}: ${esc(fmtLoc(locs.get(c.code) || [], true) || "nije u albumima")}`).join("<br>");
      const inAlb = cards.reduce((s, c) => s + (locs.get(c.code) || []).length, 0), van = Math.min(r.n, r.own) - inAlb; // rune ima više nego što staje u album
      return `<tr><td class="pd-box">☐</td><td class="pd-q">${r.n}</td><td><b>${esc(r.d)} runa</b> <span class="pd-what">imaš ${r.own}</span></td><td></td><td></td><td>${loc || '<span class="pd-van">nemaš je</span>'}${loc && van > 0 ? `<br><span class="pd-van">još ${van} van albuma</span>` : ""}</td></tr>`;
    }).join("");
    const bfs = d.bfs.map((c) => row(c, 1).html).join("");
    const nMain = d.main.reduce((a, x) => a + x.q, 0), n = nMain + (d.chosen ? 1 : 0);
    return `<section class="pd">
      <h1>${esc(d.leg.name)}</h1>
      <p class="pd-sub">${esc(d.leg.dom.join(" + "))} · glavni špil ${n}/40 · ${esc(new Date().toLocaleDateString("sr-RS"))}</p>
      ${d.notes.length ? `<ul class="pd-notes">${d.notes.map((x) => `<li>${esc(x.t)}</li>`).join("")}</ul>` : ""}
      <table><thead>${head}</thead><tbody>${heroes.map((x) => x.html).join("")}</tbody></table>
      <h2>Glavni špil (${nMain} ${kartaWord(nMain)}, redom kako su u albumima)</h2>
      <table><thead>${head}</thead><tbody>${main.map((x) => x.html).join("")}</tbody></table>
      <h2>Rune (12)</h2><table><thead>${head}</thead><tbody>${runeRows}</tbody></table>
      <h2>Bojna polja</h2><table><thead>${head}</thead><tbody>${bfs || '<tr><td colspan="6">Nemaš bojnih polja.</td></tr>'}</tbody></table>
      <p class="pd-legenda">A = album, str. = strana, m. = mesto na strani (1-3 gornji red, 4-6 srednji, 7-9 donji). Raspored: ${ALB.n} ${ALB.n === 1 ? "album" : "albuma"}, ${albPref.m === "do3" ? "do 3 primerka" : albPref.m === "sve" ? "svi primerci" : "po jedan primerak"} svake karte, kao u kartici „Albumi“.</p>
    </section>`;
  }
  function printHTML(html) { // štampa samo ovaj sadržaj, bez ostatka stranice
    let box = $("#print-box"); if (!box) { box = document.createElement("div"); box.id = "print-box"; document.body.append(box); }
    box.innerHTML = html; document.body.classList.add("print-box-on");
    const done = () => { document.body.classList.remove("print-box-on"); box.innerHTML = ""; window.removeEventListener("afterprint", done); };
    window.addEventListener("afterprint", done);
    window.print();
  }

  /* ============ proizvodi: šta je kupljeno i šta se još prodaje (od 14. 12. 2026) ============ */
  // Gotovi špilovi (SPILOVI iz data/proizvodi.js) imaju stalan spisak karata, pa se iz kolekcije vidi koji
  // verovatno imaš: od kolekcije se prvo oduzmu karte upisanih kupljenih špilova, pa se za ostale broji koliko
  // njihovih karata (bez runa) preostaje. Boosteri, bundle-ovi i kitovi su nasumični - njih upisuje korisnik.
  // Kupljeno: {ime proizvoda kao na TCGplayer-u: broj komada} → localStorage rb-kupljeno + save/riftbound-proizvodi.json.
  const K_KUP = "rb-kupljeno";
  // šta je korisnik kupio do 14. 12. 2026 (CLAUDE.md, potvrdio 18. 10.); samo za njegovu kolekciju, ne na webu i u paketu
  const KUP_SEED = { "Origins - Proving Grounds Box Set": 1, "Vendetta - Showdown Decks: Zed vs Shen": 1, "Unleashed - Champion Deck (Vi)": 1, "Vendetta - Vault Bundle": 1, "Spiritforged - Booster Pack": 3 };
  let KUP = store.get(K_KUP) || null;
  const SPIL_PRAG = 0.9; // „verovatno imaš“: bar 90 % karata špila (bez runa) je u kolekciji
  state.prodF = "sve";
  const prodDeckCards = (d) => d.karte.split(/\s+/).map((x) => { const [q, code] = x.split("x"); return { q: +q, code, c: BY.get(code.toLowerCase()) || null }; });
  // da li proizvod ide u spisak: bez kutija od više displeja (Case), displeja gotovih špilova (6 istih špilova) i pojedinačnih karata
  const prodShown = (n) => !/\bCase$/.test(n) && !/(Champion Deck|Showdown Decks).*Display$/.test(n) && /(Deck|Booster|Bundle|Box|Kit|Pack|Collection|Runes)/.test(n);
  function prodCatalog() {
    const tcg = new Map(((PRICES && PRICES.proizvodi) || []).map((p) => [p.n, p]));
    const out = [], seen = new Set();
    for (const s of SPILOVI) { const t = tcg.get(s.ime); out.push({ n: s.ime, s: s.set, sl: t?.sl, d: t?.d, id: t?.id, img: t?.img, fix: s }); seen.add(s.ime); }
    for (const p of tcg.values()) if (!seen.has(p.n) && prodShown(p.n)) { out.push({ n: p.n, s: p.s, sl: p.sl, d: p.d, id: p.id, img: p.img }); seen.add(p.n); }
    for (const n of Object.keys(KUP || {})) if (!seen.has(n)) out.push({ n, s: "", sl: "Ostalo", d: "" }); // upisano, a TCGplayer ga (više) nema
    return out;
  }
  // status gotovih špilova: { st: "kupljeno" | "verovatno" | "delom" | "nemas", have, need, lacks };
  // za kupljene i bez = koliko kupljenih komada nema svoje karte u kolekciji (od 15. 12. 2026)
  function prodStatus(cat) {
    const pool = { ...COLL }, out = new Map();
    const take = (cards, n) => { for (let i = 0; i < n; i++) for (const x of cards) if (x.c) pool[x.c.code] = Math.max(0, (pool[x.c.code] || 0) - x.q); };
    const fixed = cat.filter((p) => p.fix).map((p) => ({ p, cards: p.fix.spilovi.flatMap(prodDeckCards) }));
    const cov = (cards) => {
      let have = 0, need = 0; const lacks = [];
      for (const x of cards) {
        if (x.c && isRune(x.c)) continue;
        need += x.q; const h = x.c ? Math.min(pool[x.c.code] || 0, x.q) : 0; have += h;
        if (h < x.q) lacks.push({ ...x, n: x.q - h });
      }
      return { have, need, lacks };
    };
    // najpotpuniji prvi: karte jednog prepoznatog špila ne mogu da „pokriju“ i drugi
    const best = (list) => list.map((f) => ({ ...f, k: cov(f.cards) })).sort((a, b) => b.k.have / b.k.need - a.k.have / a.k.need);
    for (const f of best(fixed.filter((f) => KUP[f.p.n] > 0))) {
      let bez = 0, k = null;
      for (let i = 0; i < KUP[f.p.n]; i++) { k = cov(f.cards); if (k.need && k.have / k.need >= SPIL_PRAG) take(f.cards, 1); else { bez = KUP[f.p.n] - i; break; } }
      out.set(f.p.n, { st: "kupljeno", bez, ...k });
    }
    const rest = best(fixed.filter((f) => !out.has(f.p.n)));
    for (const f of rest) {
      const k = cov(f.cards), r = k.need ? k.have / k.need : 0;
      const st = r >= SPIL_PRAG ? "verovatno" : r >= 0.5 ? "delom" : "nemas";
      if (st === "verovatno") take(f.cards, 1);
      out.set(f.p.n, { st, ...k });
    }
    return out;
  }
  // Kupljen špil upisuje svoje karte u kolekciju (korisnik 15. 12. 2026: „obeležio sam da sam kupio, ali karte se nisu
  // pojavile“) - samo kad ih kolekcija već nema, da se špil čije su karte ranije unete ne upiše dvaput.
  let prodUndo = null; // poslednji upis: { n, cards: [{code, q}], total, kup } - za „Vrati“ i za minus odmah posle plusa
  const prodAllCards = (n) => { const f = SPILOVI.find((s) => s.ime === n); return f ? f.spilovi.flatMap(prodDeckCards) : []; };
  function prodAddCards(n, kup) {
    const cards = prodAllCards(n);
    if (!cards.length || cards.some((x) => !x.c)) return false; // Radiance karte stižu tek sa cenama
    for (const x of cards) COLL[x.c.code] = (COLL[x.c.code] || 0) + x.q;
    prodUndo = { n, kup, cards: cards.map((x) => ({ code: x.c.code, q: x.q })), total: cards.reduce((a, x) => a + x.q, 0) };
    saveColl();
    return true;
  }
  function prodRemoveAdded() {
    for (const x of prodUndo.cards) { COLL[x.code] = Math.max(0, (COLL[x.code] || 0) - x.q); if (!COLL[x.code]) delete COLL[x.code]; }
    prodUndo = null;
    saveColl();
  }
  function prodChange(n, d) {
    const bez = () => prodStatus(prodCatalog()).get(n)?.bez || 0;
    const before = bez();
    if (d < 0 && prodUndo?.n === n && prodUndo.kup) prodRemoveAdded(); // pogrešan plus: vrati i karte
    KUP[n] = Math.max(0, Math.min(999, (KUP[n] || 0) + d)); if (!KUP[n]) delete KUP[n];
    prodSave();
    if (d > 0 && bez() > before) prodAddCards(n, true);
  }
  function prodLoad(srv) { // srv = {kupljeno} sa servera ili null
    if (srv && srv.kupljeno && typeof srv.kupljeno === "object") KUP = srv.kupljeno;
    if (!KUP || typeof KUP !== "object") { KUP = NOSEED ? {} : { ...KUP_SEED }; prodSave(); }
    else if (SERVER && !srv?.kupljeno) prodSave(); // prvi put sa serverom: upiši u folder save
  }
  let kupTimer = 0;
  function prodSave() {
    store.set(K_KUP, KUP);
    if (!SERVER) return;
    clearTimeout(kupTimer);
    kupTimer = setTimeout(() => fetch("/api/proizvodi", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(KUP) })
      .then((r) => { if (!r.ok) throw new Error(); }).catch(() => setSaveMsg("Spisak kupljenih proizvoda nije sačuvan u folder save (server ne odgovara). Za sada je sačuvan u pregledaču.", true)), 300);
  }
  const prodPrice = (p) => (p.id && PRICES ? priceOf(p.id) : null);
  const pl = (n, one, few, many) => (n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many);
  const iList = (a) => (a.length > 1 ? a.slice(0, -1).join(", ") + " i " + a[a.length - 1] : a.join(""));
  // gotov špil čiji spisak još nije objavljen (Legacy pre izlaska)
  const prodIsDeck = (p) => !!p.fix || /Champion Deck|Showdown Decks|Proving Grounds Box Set/.test(p.n);
  const datumSr = (d) => (d ? d.split("-").reverse().map((x) => String(+x)).join(". ") + "." : "");
  function prodRowHTML(p, S) {
    const n = KUP[p.n] || 0, s = S.get(p.n), v = prodPrice(p);
    const soon = p.d && p.d > new Date().toISOString().slice(0, 10);
    const badge = n ? `<span class="pr-st kup">Kupljeno${n > 1 ? ` ×${n}` : ""}</span>`
      : !s ? "" : s.st === "verovatno" ? `<span class="pr-st ver">Verovatno imaš</span>`
      : `<span class="pr-st ${s.st}">${s.have} od ${s.need} ${kartaWord(s.need)}</span>`;
    const decks = p.fix ? p.fix.spilovi : [];
    return `<div class="pr-row ${n ? "is-kup" : s?.st === "verovatno" ? "is-ver" : ""}">
      <span class="pr-img">${p.img ? `<img loading="lazy" src="${esc(p.img)}" alt="" onerror="this.remove()">` : ""}</span>
      <div class="pr-main">
        <div class="pr-n"><b>${esc(p.n)}</b>${badge}${soon ? `<span class="pr-st soon">izlazi ${esc(datumSr(p.d))}</span>` : ""}</div>
        <div class="hint">${p.fix ? (decks.length > 1 ? `Gotovi špilovi: ${esc(iList(decks.map((d) => d.ime)))}` : "Gotov špil") + " - stalan spisak karata" : prodIsDeck(p) ? "Gotov špil - spisak karata još nije objavljen" : "Nasumičan sadržaj - upisuješ sam"}${v != null ? ` · <b>${usd(v)}</b>` : ""}${p.id ? ` · <a href="https://www.tcgplayer.com/product/${p.id}" target="_blank" rel="noopener">TCGplayer</a>` : ""}</div>
        ${prodUndo?.n === p.n ? `<p class="pr-add ok"><b>U kolekciju je dodato ${prodUndo.total} ${kartaWord(prodUndo.total)}.</b> Ako su uz špil išli i boosteri, karte iz njih upiši u „Dodaj karte u kolekciju“. <button class="btn" type="button" data-kup-undo="1">Vrati</button></p>` : ""}
        ${n && s?.bez ? `<p class="pr-add">Karte ${s.bez > 1 ? `za ${s.bez} kupljena komada` : decks.length > 1 ? "ovih špilova" : "ovog špila"} nisu u kolekciji (nalazim ${s.have} od ${s.need}, bez runa). ${prodAllCards(p.n).every((x) => x.c) ? `<button class="btn primary" type="button" data-kup-add="${esc(p.n)}">Dodaj karte u kolekciju (${prodAllCards(p.n).reduce((a, x) => a + x.q, 0)})</button>` : pricesErr ? "Podaci o kartama trenutno nisu dostupni." : "Učitavam podatke o kartama…"}</p>` : ""}
        ${s && s.st !== "kupljeno" && !n ? `${s.st === "verovatno" ? `<p class="hint">U kolekciji imaš ${s.have} od ${s.need} ${kartaWord(s.need)} ${decks.length > 1 ? "ovih špilova" : "ovog špila"} (bez runa), a nije upisan kao kupljen.</p>` : ""}
          ${s.lacks.length ? `<details class="pr-lacks"><summary>${s.st === "verovatno" ? "Koje karte ne nalazim" : decks.length > 1 ? "Šta ti fali iz ovih špilova" : "Šta ti fali iz ovog špila"} (${s.lacks.reduce((a, x) => a + x.n, 0)})</summary>
            <ul>${s.lacks.map((x) => `<li>${x.c ? `<button type="button" class="linkish" data-open="${esc(x.c.code)}">${esc(x.c.name)}</button>` : esc(x.code)} <code>${esc(x.code)}</code>${x.n > 1 ? ` ×${x.n}` : ""}</li>`).join("")}</ul></details>` : ""}` : ""}
      </div>
      <div class="pr-ctl">
        ${!n && s?.st === "verovatno" ? `<button class="btn primary" type="button" data-kup="${esc(p.n)}" data-kd="1">Da, kupio sam</button>` : ""}
        <div class="ctl"><button class="btn" type="button" data-kup="${esc(p.n)}" data-kd="-1" aria-label="Manje" ${n ? "" : "disabled"}>−</button><span class="n">${n}</span><button class="btn" type="button" data-kup="${esc(p.n)}" data-kd="1" aria-label="Kupio sam još jedan">+</button></div>
      </div></div>`;
  }
  function renderProducts() {
    if ((SERVER || WEB) && !PRICES && !pricesErr) loadPrices().then(() => { if (state.tab === "proizvodi") renderProducts(); }, () => { if (state.tab === "proizvodi") renderProducts(); });
    const cat = prodCatalog(), S = prodStatus(cat);
    const isKup = (p) => KUP[p.n] > 0, isVer = (p) => S.get(p.n)?.st === "verovatno";
    const want = (p) => state.prodF === "sve" || (state.prodF === "imam" ? isKup(p) || isVer(p) : !isKup(p) && !isVer(p) && !(p.d && p.d > new Date().toISOString().slice(0, 10)));
    const fixed = cat.filter((p) => p.fix), other = cat.filter((p) => !p.fix);
    const sum = (list) => list.reduce((a, p) => a + (prodPrice(p) || 0), 0);
    const nKup = cat.filter(isKup).reduce((a, p) => a + KUP[p.n], 0);
    const kupVal = cat.reduce((a, p) => a + (KUP[p.n] || 0) * (prodPrice(p) || 0), 0);
    const ver = fixed.filter((p) => !isKup(p) && isVer(p));
    const missFix = fixed.filter((p) => !isKup(p) && !isVer(p) && !(p.d && p.d > new Date().toISOString().slice(0, 10)));
    const groups = new Map();
    for (const p of other.filter(want).sort((a, b) => (a.d || "9").localeCompare(b.d || "9") || a.n.localeCompare(b.n))) {
      const k = p.sl || p.s || "Ostalo"; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(p);
    }
    const setRank = (p) => { const i = MAIN_SETS.indexOf(p.s); return i < 0 ? 99 : i; };
    const fixShown = fixed.filter(want).sort((a, b) => setRank(a) - setRank(b) || a.n.localeCompare(b.n));
    $("#app").innerHTML = `<div class="prods">
      <section class="panel">
        <div><h2>Proizvodi</h2><p class="hint">Šta si kupio i šta se još prodaje. Gotovi špilovi imaju uvek iste karte, pa se iz kolekcije vidi koje verovatno imaš; kad upišeš da si kupio špil (+), njegove karte se same dodaju u kolekciju ako ih već nema. Boosteri, bundle-ovi i kitovi su nasumični, pa karte iz njih upisuješ sam. Cene su sa TCGplayer-a, u dolarima.</p></div>
        <div class="collection-counts cv-counts">
          <div><strong>${nKup}</strong><span>${pl(nKup, "kupljen proizvod", "kupljena proizvoda", "kupljenih proizvoda")}${kupVal ? ` (danas oko ${usd(kupVal)})` : ""}</span></div>
          <div><strong>${ver.length}</strong><span>${pl(ver.length, "gotov špil verovatno imaš, a nije upisan", "gotova špila verovatno imaš, a nisu upisana", "gotovih špilova verovatno imaš, a nisu upisani")}</span></div>
          <div><strong>${missFix.length}</strong><span>${pl(missFix.length, "gotov špil ti fali", "gotova špila ti fale", "gotovih špilova ti fali")}${PRICES && missFix.length ? ` (oko ${usd(sum(missFix))})` : ""}</span></div>
        </div>
        <div class="chips">${[["sve", "Sve"], ["fali", "Šta mi fali"], ["imam", "Šta imam"]].map(([k, l]) => `<button class="chip" type="button" data-prod-f="${k}" aria-pressed="${state.prodF === k}">${l}</button>`).join("")}</div>
      </section>
      <section class="panel"><h2>Gotovi špilovi</h2>
        ${fixShown.map((p) => prodRowHTML(p, S)).join("") || '<p class="hint">Ništa za ovaj izbor.</p>'}
        <p class="hint">Spiskovi karata: riftmana.com (Champion i Showdown špilovi) i kutija Proving Grounds. Legacy Champion špilovi (izlaze 29. 1. 2027) dobiće spisak kad bude objavljen.</p>
      </section>
      <section class="panel"><h2>Ostalo u prodaji (nasumičan sadržaj)</h2>
        ${(SERVER || WEB) && !PRICES ? `<p class="hint">${pricesErr ? "Spisak proizvoda trenutno nije dostupan (nema veze sa TCGplayer-om)." : "Učitavam spisak proizvoda sa TCGplayer-a…"}</p>`
          : !SERVER && !WEB ? `<p class="hint">Spisak proizvoda i cene stižu preko servera aplikacije. Otvori aplikaciju prečicom na desktopu.</p>`
          : [...groups].map(([g, list]) => `<div class="pr-group"><span class="label">${esc(g)}${list[0].d ? ` · ${esc(datumSr(list[0].d))}` : ""}</span>${list.map((p) => prodRowHTML(p, S)).join("")}</div>`).join("") || '<p class="hint">Ništa za ovaj izbor.</p>'}
      </section></div>`;
  }

  /* ============ predložene izmene kupljenog špila (od 15. 12. 2026) ============ */
  // Korisnik: „da li program … predlaže neke izmene na osnovu karata“. Za kupljen gotov špil (SPILOVI) traži parove
  // „izbaci → ubaci“ od karata koje korisnik već ima. Iz teksta karata se čita na čemu špil počiva (TEME: ko nešto
  // donosi - `d`, a ko od toga ima korist - `t`), pa karta vredi koliko ima parova u špilu; retkost je sporedna.
  const bareText = (c) => { // tekst bez podsetnika u zagradama, malim slovima
    let t = String(c.txt || "").replace(/&quot;/g, '"').replace(/&gt;/g, ">").replace(/:rb_([a-z0-9_]+):/g, ":$1:"), p;
    do { p = t; t = t.replace(/\([^()]*\)/g, " "); } while (t !== p);
    return t.toLowerCase().replace(/’/g, "'").replace(/\s+/g, " ").trim();
  };
  const hasTag = (c, t) => c.tags.some((x) => norm(x) === norm(t));
  // k = naziv teme; dt / tt = kako se u razlogu kaže za kartu koja to donosi / koristi; mora = bez parova karta ne radi svoje
  const TEME = [
    { k: "odbacivanje karata", dt: "odbacuje karte", tt: "dobija nešto kad odbaciš kartu",
      d: (t) => /\bdiscard (a|\d)/.test(t) && !/(opponent|player|they)[^.]*discard/.test(t), t: (t) => /(when|if) you('ve)? discard|discarded/.test(t) },
    { k: "karte iz trash-a", dt: "puni trash", tt: "koristi karte iz trash-a",
      d: (t) => /\[burn|into your trash/.test(t) && !/opponent[^.]*burn/.test(t), t: (t) => /\[flow\]|(from|in) your trash/.test(t.replace(/recycle (a|\d)[^.:]*from your trash|with (my|this) name in your trash/g, "")) },
    { k: "sakrivene karte (Hidden)", dt: "ima Hidden", tt: "dobija nešto od sakrivenih karata",
      d: (t) => /^\[hidden\]/.test(t), t: (t) => /play a card from face ?down|facedown card|a card with \[hidden\]|\bhide (a|cards|an additional)/.test(t) },
    { k: "pomeranje jedinica", dt: "pomera jedinice", tt: "dobija nešto kad se jedinica pomeri",
      d: (t) => /\[ganking\]|\bmove (a|another|up to \d|any number of) (friendly )?units?( of your| you control)?\b/.test(t) && !/move a unit (with|from a battlefield)/.test(t), t: (t) => /when(ever)? (i|a friendly unit|another friendly unit|you) moves?\b/.test(t) },
    { k: "oprema (Equipment)", dt: "i sama je oprema", tt: "traži opremu", d: (t, c) => hasTag(c, "Equipment"), t: (t, c) => !hasTag(c, "Equipment") && /\[weaponmaster\]|equipment|equipped/.test(t) },
    { k: "gear", dt: "donosi gear", tt: "koristi gear", d: (t, c) => c.type === "Gear" || /play (a|an|two|three|\d)[^.]*gear tokens?/.test(t), t: (t) => /friendly gear|your gear|gear you control|you play a gear|each gear|other gear/.test(t) && !/additional cost[^.]*gear/.test(t) },
    { k: "spelovi", dt: "spel je", tt: "dobija nešto kad igraš spelove", d: (t, c) => c.type === "Spell", t: (t) => /when(ever)? you play (a|your|another)[^.]*spell|your spells|next spell|spells? you('ve)? play|return a spell from/.test(t) },
    { k: "mnogo jedinica", dt: "brzo dodaje jedinice", tt: "vredi više što imaš više jedinica",
      d: (t, c) => /play (a|an|two|three|four|\d)[^.]*unit tokens?/.test(t) || (c.type === "Unit" && c.e <= 2), t: (t) => /(your|other friendly|all friendly|your other) units\b|friendly units (have|get|enter)|each (other )?friendly unit|or more other friendly units/.test(t) },
    { k: "Buff", dt: "daje Buff", tt: "koristi Buff", d: (t) => /\bbuff (a|me|another|it|them|up|your|each|friendly|this)|\[buff\]/.test(t), t: (t) => /\bbuffed\b|spend (a|my|\d|any)[^.]*buff|has a buff|have a buff/.test(t) },
    { k: "XP", mora: true, dt: "donosi XP", tt: "troši ili traži XP", d: (t) => /\[hunt|gain \d+ xp/.test(t), t: (t) => /\[level|spend \d+ xp/.test(t) },
    { k: "Stun", dt: "daje Stun", tt: "dobija nešto od Stun-a", d: (t) => /\[?\bstun\]? (a|an|it|up|each|that|all)/.test(t), t: (t) => /\bstunned\b|when you \[?stun/.test(t) },
    { k: "Empower", dt: "ima Empower", tt: "koristi osnažene karte (Empower)", d: (t) => /\[empower\]/.test(t), t: (t) => /\bempower (something|a|another|up)|(other|another|friendly|your)[^.]{0,30}\[?empowered|(something|unit|card|you control) becomes? \[?empowered/.test(t) },
    { k: "jedinice koje ginu", dt: "vredi i kad pogine", tt: "dobija nešto kad ti jedinica pogine", d: (t) => /\[deathknell\]|\[temporary\]/.test(t), t: (t) => /kill (a|another|one of your) friendly unit|when(ever)? (a|another|one or more)[^.]*friendly units?[^.]* dies?/.test(t) },
    { k: "jake jedinice (5+ Might)", dt: "ima 5 ili više Might-a", tt: "traži jedinice sa 5 ili više Might-a", d: (t, c) => c.type === "Unit" && c.m >= 5, t: (t) => /\[mighty\]|5 :might: or more/.test(t) },
    { k: "više karata u jednom potezu", m: 0.45, dt: "jeftina je", tt: "jača je kad u istom potezu odigraš još neku kartu", d: (t, c) => c.e != null && c.e <= 2 && isMain(c), t: (t) => /\[legion\]|cards? you've played this turn|played another card/.test(t) },
  ];
  // vrste koje tekst drugih karata pominje („Your Mechs…“)
  for (const v of ["Mech", "Poro", "Dragon", "Cat", "Dog", "Bird", "Pirate", "Spirit", "Demon", "Fae", "Elite", "Trifarian", "Yordle", "Sentinel", "Spider"]) {
    const re = new RegExp(`\\b${v}s?\\b`, "i"), tok = new RegExp(`play [^.]*\\b${v}s?\\b[^.]*token`, "i");
    TEME.push({ k: `vrsta ${v}`, dt: `i sama je ${v}`, tt: `jača ili koristi vrstu ${v}`, d: (t, c) => hasTag(c, v) || tok.test(t), t: (t) => re.test(t.replace(/play [^.]*tokens?[^.]*/g, " ")) });
  }
  const TEME_C = new WeakMap(); // karta → { d, t: redni brojevi tema koje donosi / koristi, v: vrednost samog teksta i Might-a }
  function temeOf(c) {
    let r = TEME_C.get(c); if (r) return r;
    const t = bareText(c), N = { a: 1, an: 1, two: 2, three: 3, four: 4 }, num = (s) => N[s] || +s || 1;
    r = { d: [], t: [], v: 0 };
    TEME.forEach((x, i) => { if (x.d(t, c)) r.d.push(i); if (x.t(t, c)) r.t.push(i); });
    // gruba vrednost onoga što karta sama radi (vučenje, šteta, tokeni, ključne reči)
    let v = 0; const each = (re, f) => { for (const m of t.matchAll(re)) v += f(m); };
    each(/\bdraw (\d)/g, (m) => 0.35 * +m[1]); if (/(controller|each|they) draws? /.test(t)) v -= 0.35;
    v += 0.15 * Math.max(0, ...[...t.matchAll(/deal (\d)/g)].map((m) => +m[1]));
    if (!/(opponent|player|they)[^.]*discard/.test(t)) each(/(?<!when you )\bdiscard (a|\d)/g, (m) => -0.25 * num(m[1])); // odbacivanje je trošak, osim ako špil od njega ima koristi
    each(/\[assault ?(\d?)\]/g, (m) => 0.12 * num(m[1])); each(/\[shield ?(\d?)\]/g, (m) => 0.1 * num(m[1]));
    each(/\[(accelerate|deflect|ganking|ambush|hidden|stun|weaponmaster|tank|deathknell|repeat|quick-draw)[^\]]*\]/g, () => 0.18);
    each(/play (an?|two|three|four) (?:ready )?(\d) (?::might:|might)[^.]*unit token/g, (m) => 0.25 * num(m[1]) * +m[2]);
    each(/gold gear token/g, () => 0.25); each(/enters? ready/g, () => 0.3); each(/channel \d/g, () => 0.4); each(/\+(\d) (?::might:|might)/g, (m) => 0.1 * +m[1]);
    if (/kill (a|an) (enemy )?unit|banish an enemy unit/.test(t)) v += 0.9; if (/(move|moves?) an enemy unit|return (a|an)[^.]*unit/.test(t)) v += 0.35;
    if (/\[?buff\]? (up|a|me|another)/.test(t)) v += 0.25;
    if (/as an additional cost to play (me|this), (return|kill|discard|recycle|spend)/.test(t)) v -= 0.8;
    const body = c.type === "Unit" ? Math.max(-1.2, Math.min(0.8, 0.35 * ((c.m || 0) - (c.e || 0)))) : 0;
    r.v = Math.min(1.4, v) + body - 0.12 * (c.p || 0) + 0.2 * (c.rar === "Epic" ? 2 : c.rar === "Rare" ? 1 : 0);
    TEME_C.set(c, r); return r;
  }
  // odgovor na protivničku jedinicu: takva karta se menja samo drugom takvom, da špil ne ostane bez odgovora
  const isAnswer = (c) => c.type !== "Unit" && /deal \d|deal its|deal damage|kill (it|an? (enemy )?unit|all|each)|banish it|return (a|an|it|up to)[^.]*(unit|owner's hand)|-\d+ (:might:|might)|\[?stun\]? (a|an|up|each)|move (an enemy|a) unit|choose a unit at a battlefield|a unit at a battlefield or a gear \[temporary\]/.test(bareText(c));
  function deckThemes(leg, cards) { // koliko karata donosi (d) i koristi (t) svaku temu; ld / lt = isto za Legenda
    const d = TEME.map(() => 0), t = TEME.map(() => 0);
    for (const x of cards) { const k = temeOf(x.c); k.d.forEach((i) => (d[i] += x.q)); k.t.forEach((i) => (t[i] += x.q)); }
    const l = temeOf(leg); // Legend je stalno u igri, pa se u oceni računa kao 4 karte
    return { d, t, ld: new Set(l.d), lt: new Set(l.t) };
  }
  function fitOf(leg, c, th, self) { // { s: ocena, w: [{ i, n, v, uz }] } - self = 1 za kartu koja je već u špilu (ne broji samu sebe)
    const x = temeOf(c), w = []; let s = 0, dead = false;
    for (const i of x.t) {
      const n = th.d[i] - (self && x.d.includes(i) ? 1 : 0), nw = n + (th.ld.has(i) ? 4 : 0), v = 1.5 * (TEME[i].m || 1) * Math.min(1, nw / 8);
      if (nw < 3) { if (TEME[i].mora) dead = true; s -= 0.3; } else { s += v; w.push({ i, n, v, uz: "d" }); }
    }
    for (const i of x.d) { // što je nečega već mnogo, sledeća takva karta vredi manje
      const n = th.t[i] - (self && x.t.includes(i) ? 1 : 0), nw = n + (th.lt.has(i) ? 4 : 0), v = 1.2 * (TEME[i].m || 1) * Math.min(1, nw / 6) * Math.min(1, 8 / Math.max(1, th.d[i]));
      if (nw >= 2) { s += v; if (n >= 2 || th.lt.has(i)) w.push({ i, n, v, uz: "t", leg: th.lt.has(i) }); }
    }
    s = dead ? -0.6 : Math.min(2.6, s);
    if (self && /with (my|this) name/.test(bareText(c))) s += 0.8; // računa na više primeraka iste karte
    return { s: s + x.v + (hasTag(c, champOf(leg)) ? 1.2 : 0), w: dead ? [] : w.sort((a, b) => b.v - a.v) };
  }
  const IZM_MAX = 8, IZM_PRAG = 0.9; // najviše karata za zamenu; koliko nova mora da bude bolja (fabrički špil ima prednost)
  const boughtDecks = () => SPILOVI.filter((s) => KUP && KUP[s.ime] > 0).flatMap((s) => s.spilovi.map((d) => ({ p: s.ime, ime: d.ime, n: KUP[s.ime], cards: prodDeckCards(d) })));
  function deckChanges(deck, all) {
    const leg = deck.cards.find((x) => x.c && isLegend(x.c))?.c; if (!leg || deck.cards.some((x) => !x.c)) return null;
    const main = new Map(); for (const x of deck.cards) if (isMain(x.c)) main.set(x.c, (main.get(x.c) || 0) + x.q);
    const orig = new Map(main), th = deckThemes(leg, [...main].map(([c, q]) => ({ c, q }))); // tema ostaje ona iz kutije, zamene je ne pomeraju
    const held = new Map(); // primerci koje drže ostali kupljeni špilovi
    for (const o of all) if (o.ime !== deck.ime || o.p !== deck.p) for (const x of o.cards) if (x.c && isMain(x.c)) { const h = held.get(x.c) || { q: 0, u: [] }; h.q += x.q * o.n; h.u.push(o.ime); held.set(x.c, h); }
    const own = (c) => COLL[c.code] || 0, o0 = (c) => orig.get(c) || 0;
    const loose = (c) => Math.max(0, own(c) - o0(c) * deck.n - (held.get(c)?.q || 0));
    const sig = () => [...main].reduce((s, [c, q]) => s + (c.sup === "Signature" ? q : 0), 0);
    const ins = DB.filter((c) => legalFor(leg, c) && own(c) > o0(c) && o0(c) < 3).map((c) => ({ c, f: fitOf(leg, c, th, 0), fr: loose(c) }));
    const outs = [...main.keys()].filter((c) => !hasTag(c, champOf(leg)) && c.sup !== "Signature").map((c) => ({ c, f: fitOf(leg, c, th, 1) }));
    const pairs = [];
    for (const a of outs) for (const b of ins) {
      if (a.c === b.c || (a.c.type === "Unit") !== (b.c.type === "Unit") || Math.abs((a.c.e || 0) - (b.c.e || 0)) > 1) continue;
      if (isAnswer(a.c) && !isAnswer(b.c)) continue;
      const g = b.f.s - a.f.s - (a.c.dom[0] !== b.c.dom[0] ? 0.15 : 0) - (b.fr ? 0 : 0.8);
      const why = g >= IZM_PRAG ? whyIn(a.c, b.c, b.f) : [];
      if (why.length) pairs.push({ a, b, g, why });
    }
    pairs.sort((x, y) => y.g - x.g);
    const out = [], added = new Set(), removed = new Set(); let left = IZM_MAX;
    for (const { a, b, why } of pairs) {
      if (!left || added.has(a.c) || removed.has(b.c)) continue;
      const max = /\[unique\]/.test(bareText(b.c)) ? 1 : b.c.sup === "Signature" ? Math.min(3, 3 - sig() + (main.get(b.c) || 0)) : 3;
      const done = (main.get(b.c) || 0) - o0(b.c), n = Math.min(main.get(a.c) || 0, max - (main.get(b.c) || 0), (b.fr || own(b.c) - o0(b.c)) - done, left);
      if (n < 1) continue;
      main.set(a.c, main.get(a.c) - n); main.set(b.c, (main.get(b.c) || 0) + n); added.add(b.c); removed.add(a.c); left -= n;
      out.push({ a: a.c, b: b.c, fa: a.f, fb: b.f, n, why, iz: b.fr ? [] : held.get(b.c)?.u || [] });
    }
    const teme = TEME.map((x, i) => ({ k: x.k, i, d: th.d[i], t: th.t[i], v: Math.min(th.d[i] + (th.ld.has(i) ? 4 : 0), 8) * Math.min(th.t[i] + (th.lt.has(i) ? 4 : 0), 6) * (x.m || 1) }))
      .filter((x) => x.v >= 12 && !x.k.startsWith("više")).sort((x, y) => y.v - x.v).slice(0, 3);
    return { leg, deck, out, teme, total: [...main.values()].reduce((s, q) => s + q, 0) };
  }
  // razlog zamene, rečima; prazno = nema šta da se kaže, pa se zamena i ne predlaže
  const uzTemu = (w) => (w.n >= 3 || w.leg) && !(w.uz === "t" && TEME[w.i].m);
  function whyIn(a, b, f) {
    const out = [], seen = new Set(), t = bareText(b), ta = bareText(a);
    for (const w of f.w) {
      if (!uzTemu(w) || seen.has(w.i) || out.length > 1) continue; seen.add(w.i);
      const u = `${w.n} ${kartaWord(w.n)}`, x = TEME[w.i];
      const kome = w.n < 2 ? (w.uz === "d" ? "za to je tu tvoj Legend" : "to koristi tvoj Legend") : w.uz === "d" ? `u špilu ${pl(w.n, "je", "su", "je")} ${u} za to` : `u špilu ${u} to korist${pl(w.n, "i", "e", "i")}${w.leg ? ", a i Legend" : ""}`;
      out.push(`${w.uz === "d" ? x.tt : x.dt} - ${kome}`);
    }
    if (b.type === "Unit" && (b.m || 0) > (a.m || 0) && (b.e || 0) <= (a.e || 0)) out.push(`Might ${b.m} umesto ${a.m || 0} za ${b.e === a.e ? "istu" : "manju"} energiju`);
    if (out.length < 2 && /kill an enemy unit|banish an enemy unit/.test(t)) out.push("skida protivničku jedinicu");
    if (out.length < 2 && /play (a|an|two|three|four) [^.]*unit token/.test(t) && !/unit token/.test(ta)) out.push("dodaje još jedinica na tablu");
    if (out.length < 2 && /(^|[^a-z])draw \d/.test(t) && !/(^|[^a-z])draw \d/.test(ta)) out.push("vuče karte");
    return out;
  }
  // Predlog špila: zamene za kupljen gotov špil sa ovim Legendom
  function changesHTML(r, locs) {
    const n = r.out.reduce((s, x) => s + x.n, 0);
    const card = (c, q, sta) => `<button type="button" class="izm-card ${sta}" data-open="${esc(c.code)}" title="${esc(c.name)}">${c.img ? `<img loading="lazy" src="${esc(c.img)}" alt="" onerror="this.remove()">` : ""}<span><em>${sta === "van" ? "Izbaci" : "Ubaci"} ${q}×</em><b>${esc(c.name)}</b><small>${esc(c.code.toUpperCase())} · energija ${c.e ?? "-"}${c.type === "Unit" ? ` · Might ${c.m ?? 0}` : ""}</small></span></button>`;
    return `<section class="izm"><h3>Predložene izmene za kupljeni špil „${esc(r.deck.ime)}“</h3>
      <p class="hint">${esc(r.deck.p)}. ${r.out.length ? `Zamene od karata koje već imaš: ${n} ${kartaWord(n)} napolje, isto toliko unutra, pa špil ostaje na ${r.total}. Energija i broj jedinica ostaju približno isti.` : "Među kartama koje imaš nema nijedne koja bi ovaj špil jasno popravila. Ostavi ga kakav je."}</p>
      ${r.teme.length ? `<div class="izm-teme"><span class="label">Na čemu špil počiva</span>${r.teme.map((x) => `<span class="izm-tema"><b>${esc(x.k)}</b> ${x.d} ${kartaWord(x.d)} donos${pl(x.d, "i", "e", "i")}, ${x.t} korist${pl(x.t, "i", "e", "i")}</span>`).join("")}</div>` : ""}
      ${r.out.map((x) => { const l = locs.get(x.b.code) || []; return `<div class="izm-row">${card(x.a, x.n, "van")}<span class="izm-str" aria-hidden="true">→</span>${card(x.b, x.n, "unutra")}
        <div class="izm-why"><p>${esc(cap(x.why.join("; ")))}.</p><p class="hint">${x.fa.w.some(uzTemu) ? "Stara karta se sa ostatkom špila slaže slabije." : "Za staru kartu program ne nalazi dobar par u špilu."}</p>
          <p class="izm-gde">${l.length ? esc(fmtLoc(l)) : "Nije u albumima"}${x.iz.length ? `<span> · pripada i špilu ${esc(iList(x.iz))}, a slobodnih primeraka nemaš</span>` : ""}</p></div></div>`; }).join("")}
      ${r.out.length ? `<p class="hint">Program ovo računa iz teksta karata i ne zna kako se špil ponaša u partiji. Uzmi predloge kao ideju, pa probaj po jednu ili dve zamene.</p>` : ""}</section>`;
  }

  function render() {
    document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("active", b.dataset.tab === state.tab));
    if (state.tab === "coll") renderColl(); else if (state.tab === "kolekcionar") renderCollector(); else if (state.tab === "album") renderAlbums(); else if (state.tab === "add") renderAddPage(); else if (state.tab === "deck") renderDeck(); else if (state.tab === "proizvodi") renderProducts(); else renderBackup();
    renderStats();
  }

  /* ============ prozor karte: tekst sa simbolima, objašnjenja i cena ============ */
  // Simboli iz teksta karte (:rb_might: …) i ključne reči ([Assault 2] …). Objašnjenja su prevod
  // podsetnika koji pišu na samim kartama; reči bez sigurnog objašnjenja se samo istaknu.
  const SVG_MIGHT = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M14.5 2.5 21.5 2.5 21.5 9.5 11 20 8.5 17.5 6.3 19.7 7.4 20.8 6 22.2 1.8 18 3.2 16.6 4.3 17.7 6.5 15.5 4 13z"/></svg>';
  const SVG_EXHAUST = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12a8 8 0 1 0 2.6-5.9"/><path d="M3 3v5h5"/></svg>';
  const SYM = {
    might: ["Might", "Snaga jedinice. U borbi (showdown) jedinica zadaje štetu jednaku svom Might-u, a uništena je kad primi toliko štete. „+2 Might this turn“ znači da je jača za 2 do kraja poteza."],
    energy: ["Energija", "Broj u krugu je trošak u energiji. Energija se plaća iscrpljivanjem (exhaust) runa."],
    rune: ["Moć domena", "Trošak u moći domena te boje. Plaća se recikliranjem rune istog domena."],
    rainbow: ["Moć bilo kog domena", "Trošak u moći koji može da se plati runom bilo kog domena."],
    exhaust: ["Exhaust", "Iscrpi ovu kartu (okreni je bočno) da bi platio sposobnost. Na početku tvog poteza karta se ponovo sprema."],
    arrow: ["Strelica", "Levo je uslov ili okidač, desno efekat koji se tada dešava."],
  };
  const KW = {
    accelerate: "Možeš da platiš dodatni trošak (energija i moć domena) da jedinica uđe spremna (ready), a ne iscrpljena.",
    action: "Igra se u tvom potezu ili tokom showdown-a.",
    reaction: "Igra se bilo kada, čak i pre nego što se razreše spelovi i sposobnosti.",
    ambush: "Možeš da je odigraš kao Reaction, na bojno polje na kome imaš jedinice.",
    assault: "Dok napada, jedinica ima toliko više Might-a (Assault 2 = +2).",
    shield: "Dok brani, jedinica ima toliko više Might-a (Shield 2 = +2).",
    backline: "Šteta u borbi joj se dodeljuje poslednjoj.",
    tank: "Šteta u borbi joj se dodeljuje prvoj.",
    deflect: "Protivnik mora da plati toliko moći bilo kog domena da bi je izabrao spelom ili sposobnošću.",
    ganking: "Može da se pomera direktno sa bojnog polja na bojno polje.",
    hidden: "Možeš da je sakriješ (licem nadole) za 1 moć bilo kog domena, pa da je kasnije odigraš kao Reaction za 0 energije.",
    hunt: "Kad jedinica osvoji ili zadrži bojno polje, dobijaš toliko XP-a.",
    level: "Efekat važi samo dok imaš bar toliko XP-a.",
    "quick-draw": "Ima Reaction; kad je odigraš, zakači je za jedinicu koju kontrolišeš.",
    temporary: "Uništava se na početku Beginning Phase svog vlasnika, pre bodovanja.",
    unique: "U špilu može biti samo 1 karta sa ovim imenom.",
    vision: "Kad je odigraš, pogledaj gornju kartu glavnog špila; možeš da je recikliraš.",
    weaponmaster: "Kad je odigraš, možeš da joj opremiš (Equip) svoju opremu za 1 moć manje, čak i ako je već zakačena.",
    equip: "Plati trošak da ovu opremu zakačiš za jedinicu koju kontrolišeš.",
    deathknell: "Efekat se dešava kad jedinica umre.",
    empower: "Plati trošak da osnažiš ovu kartu (samo ako već nije osnažena).",
    empowered: "Efekat važi dok je karta osnažena (Empower).",
    add: "Dodaje energiju ili moć za plaćanje; na to se ne može reagovati.",
    legion: "Efekat važi ako si u ovom potezu već odigrao drugu kartu.",
    mighty: "Jedinica je Mighty kad ima 5 ili više Might-a.",
  };
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  function symHTML(k, used) {
    if (k === "might") { used.add("might"); return `<span class="ic ic-might" title="Might">${SVG_MIGHT}</span>`; }
    if (k === "exhaust") { used.add("exhaust"); return `<span class="ic ic-ex" title="Exhaust">${SVG_EXHAUST}</span>`; }
    if (k === "rune_rainbow") { used.add("rainbow"); return '<i class="ic ic-rune rainbow" title="Moć bilo kog domena"></i>'; }
    let m = k.match(/^energy_(\d+)$/);
    if (m) { used.add("energy"); return `<span class="ic ic-en" title="${m[1]} energije">${m[1]}</span>`; }
    m = k.match(/^rune_([a-z]+)$/);
    if (m && DOMAINS.includes(cap(m[1]))) { used.add("rune"); const d = cap(m[1]); return `<i class="ic ic-rune" style="--c:${DCOL[d]}" title="${d} moć"></i>`; }
    return null;
  }
  // tekst (već bez HTML-a) → bezbedan HTML sa ikonicama i istaknutim ključnim rečima
  function fmtText(t, used) {
    return esc(t)
      .replace(/:rb_([a-z0-9_]+):/g, (all, k) => symHTML(k, used) ?? all)
      .replace(/\[([^\]]+)\]/g, (all, k) => {
        if (k === "&gt;") { used.add("arrow"); return '<span class="ic-arrow" title="Okidač → efekat">→</span>'; }
        if (k === "&gt;&gt;") return '<span class="ic-arrow">»</span>';
        if (/^no text$/i.test(k)) return '<span class="hint">(bez teksta)</span>';
        const base = k.replace(/\s+\d+$/, "").toLowerCase();
        if (KW[base]) used.add("kw:" + base);
        return `<span class="kw${KW[base] ? " tip" : ""}"${KW[base] ? ` title="${esc(KW[base])}"` : ""}>${k}</span>`;
      });
  }
  // tekst karte dolazi kao HTML sa riftcodex-a: zadržavaju se samo pasusi, prelomi i spiskovi
  function cardTextHTML(c, used) {
    const doc = new DOMParser().parseFromString(c.rich || `<p>${c.txt}</p>`, "text/html");
    const TAGS = { P: "p", UL: "ul", LI: "li", EM: "em", I: "em", STRONG: "strong", B: "strong" };
    const walk = (n) => [...n.childNodes].map((x) => {
      if (x.nodeType === 3) return fmtText(x.textContent, used);
      if (x.nodeType !== 1) return "";
      if (x.tagName === "BR") return "<br>";
      const t = TAGS[x.tagName];
      return t ? `<${t}>${walk(x)}</${t}>` : walk(x);
    }).join("");
    return walk(doc.body);
  }
  function legendHTML(used) {
    const sample = { might: `<span class="ic ic-might">${SVG_MIGHT}</span>`, energy: '<span class="ic ic-en">2</span>', rune: `<i class="ic ic-rune" style="--c:${DCOL.Calm}"></i>`,
      rainbow: '<i class="ic ic-rune rainbow"></i>', exhaust: `<span class="ic ic-ex">${SVG_EXHAUST}</span>`, arrow: '<span class="ic-arrow">→</span>' };
    const rows = Object.keys(SYM).filter((k) => used.has(k)).map((k) => `<dt>${sample[k]} ${SYM[k][0]}</dt><dd>${SYM[k][1]}</dd>`)
      .concat([...used].filter((k) => k.startsWith("kw:")).map((k) => k.slice(3)).map((k) => `<dt><span class="kw">${esc(cap(k))}</span></dt><dd>${esc(KW[k])}</dd>`));
    return rows.length ? `<section class="cd-legend"><span class="label">Šta znače simboli i ključne reči</span><dl>${rows.join("")}</dl></section>` : "";
  }

  // cene: TCGplayer preko servera (tcgcsv.com); keš je na serveru, ovde se učitaju jednom po otvaranju aplikacije
  let PRICES = null, pricesP = null, pricesErr = false;
  function loadPrices() {
    if (!pricesP) pricesP = fetch(WEB ? "data/cene.json" : "/api/cene").then((r) => (r.ok ? r.json() : Promise.reject(new Error("HTTP " + r.status))))
      .then((j) => { UNIT = null; pricesErr = false; return (PRICES = j); }).catch((err) => { pricesP = null; pricesErr = true; throw err; });
    return pricesP;
  }
  const usd = (v) => "$" + Number(v).toFixed(2);
  function priceHTML(c) {
    const pid = c.tp || (PRICES.kod || {})[c.code];
    const p = pid && PRICES.cene[String(pid)];
    const val = (x) => x && (x.m ?? x.l);
    if (!p || val(p.n || p.f) == null) return '<span class="label">Cena na tržištu</span><span class="hint">Trenutno nema ponuda na TCGplayer-u.</span>';
    const main = p.n && val(p.n) != null ? p.n : p.f;
    const what = (main.m != null ? "tržišna cena" : "najniža ponuda") + (main === p.f ? ", foil" : "");
    const foil = main !== p.f && val(p.f) != null ? ` · foil ${usd(val(p.f))}` : "";
    const when = new Date(PRICES.t * 1000).toLocaleString("sr-RS", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });
    return `<span class="label">Cena na tržištu</span><b>${usd(val(main))}</b>
      <span class="hint">${what}${foil}</span>
      <span class="hint">TCGplayer · ${PRICES.staro ? "stare cene (nema interneta), " : ""}${esc(when)}</span>
      <a href="https://www.tcgplayer.com/product/${encodeURIComponent(pid)}" target="_blank" rel="noopener">Pogledaj na TCGplayer-u ↗</a>`;
  }

  // broj primeraka +/- (pločice u Mojoj kolekciji i prozor karte)
  function changeQty(code, d) {
    COLL[code] = Math.max(0, Math.min(999, (COLL[code] || 0) + d)); if (!COLL[code]) delete COLL[code];
    saveColl();
    const n = COLL[code] || 0;
    // ista karta može da bude prikazana više puta (Kupljeni špil) - osveži svaku
    for (const tile of document.querySelectorAll(`.tile[data-code="${CSS.escape(code)}"]`)) {
      const nEl = tile.querySelector(".n"); if (!nEl) continue;
      nEl.textContent = n; tile.classList.toggle("unowned", !n);
      const img = tile.querySelector(".img"); let b = img.querySelector(".badge");
      if (n) { if (!b) { b = document.createElement("span"); b.className = "badge"; img.append(b); } b.textContent = n; } else if (b) b.remove();
    }
  }
  // Dodavanje iz prozora karte (korisnik 15. 12. 2026: „da može i u albumima da se dodaju karte kada klikneš na istu“).
  // Album iza prozora se preračuna odmah (karta se istakne), a ostale kartice kad se prozor zatvori.
  let cardCode = null, cardDirty = false;
  const keepScroll = (fn) => { const y = window.scrollY; fn(); window.scrollTo({ top: y, behavior: "instant" }); };
  function cardWhereHTML(code) { // gde je karta u albumima (samo dok je otvorena kartica Albumi)
    if (state.tab !== "album" || !ALB_L) return "";
    const list = ALB_L.entries.filter((e) => e.c.code === code), q = COLL[code] || 0;
    if (!list.length) return "Nemaš je, pa u albumu nema mesto.";
    if (list[0].miss) return `Nemaš je - čeka je ${esc(fmtLoc(list))}.`;
    return `U albumima: ${esc(fmtLoc(list))}${q > list.length ? ` · još ${q - list.length} van albuma` : ""}`;
  }
  function cardQty(d) {
    if (!cardCode) return;
    changeQty(cardCode, d);
    if (state.tab === "album") {
      state.albHi = albumLayout().entries.findIndex((e) => e.c.code === cardCode);
      keepScroll(renderAlbums);
    } else cardDirty = true;
    const n = COLL[cardCode] || 0;
    $("#cd-n").textContent = n;
    document.querySelector('#card-dlg [data-cd-d="-1"]').disabled = !n;
    $("#cd-where").innerHTML = cardWhereHTML(cardCode);
  }
  function openCard(code) {
    const c = BY.get(code); if (!c) return;
    let dlg = $("#card-dlg");
    if (!dlg) {
      dlg = document.createElement("dialog"); dlg.id = "card-dlg"; dlg.className = "card-dlg";
      dlg.addEventListener("click", (e) => { if (e.target === dlg || e.target.closest("[data-close]")) dlg.close(); });
      dlg.addEventListener("close", () => {
        if (!dlg.open) cardCode = null; // „close“ ume da stigne kad je već otvorena sledeća karta
        if (!cardDirty) return;
        cardDirty = false;
        if (state.tab === "add") keepScroll(renderAddResults); else if (state.tab !== "coll") keepScroll(render); // Moja kolekcija je već osvežena
      });
      document.body.append(dlg);
    }
    cardCode = c.code;
    const used = new Set();
    const text = cardTextHTML(c, used);
    const land = c.or === "landscape" || isBF(c);
    const pills = [c.type, c.sup, c.setl && `${c.setl} · ${(c.pc || c.code).toUpperCase()}`].filter(Boolean).map((t) => `<span class="cd-pill">${esc(t)}</span>`).join("")
      + (c.rar ? `<span class="cd-pill rar">${esc(c.rar)}</span>` : "");
    const rune = c.dom.length === 1 ? `<i class="ic ic-rune" style="--c:${DCOL[c.dom[0]]}"></i>` : '<i class="ic ic-rune rainbow"></i>';
    const stats = [
      c.e != null && `<div class="cd-stat"><span class="label">Energija</span><b><span class="ic ic-en">${c.e}</span></b></div>`,
      c.p ? `<div class="cd-stat"><span class="label">Moć</span><b>${c.p}<span class="cd-runes">${rune.repeat(Math.min(c.p, 6))}</span></b></div>` : "",
      c.m != null && `<div class="cd-stat"><span class="label">Might</span><b><span class="ic ic-might">${SVG_MIGHT}</span>${c.m}</b></div>`,
      `<div class="cd-stat own"><span class="label">Imaš</span><b class="cd-ctl"><button class="btn" type="button" data-cd-d="-1" aria-label="Jedna manje" title="Jedna manje" ${COLL[c.code] > 0 ? "" : "disabled"}>−</button><span id="cd-n">${COLL[c.code] || 0}</span><button class="btn" type="button" data-cd-d="1" aria-label="Dodaj jednu" title="Dodaj jednu u kolekciju">+</button></b></div>`,
    ].filter(Boolean).join("");
    const doms = c.dom.length ? c.dom.map((d) => `<span class="cd-dom"><i class="dot" style="background:${DCOL[d]}"></i>${d}</span>`).join("") : '<span class="cd-dom">Colorless</span>';
    dlg.innerHTML = `<div class="cd ${land ? "land" : ""}">
      <button class="cd-x" type="button" data-close aria-label="Zatvori" title="Zatvori">×</button>
      <div class="cd-img">${c.img ? `<img src="${esc(c.img)}" alt="${esc(c.name)}">` : ""}</div>
      <div class="cd-body">
        <div class="cd-head"><h3>${esc(c.name)}</h3><div class="cd-pills">${pills}</div></div>
        <div class="cd-stats">${stats}</div>
        <p class="cd-where" id="cd-where">${cardWhereHTML(c.code)}</p>
        <div class="cd-doms">${doms}</div>
        ${text ? `<div class="cd-text">${text}</div>` : ""}
        ${c.fl ? `<p class="cd-flavor">„${esc(c.fl)}“</p>` : ""}
        ${legendHTML(used)}
        ${c.tags.length ? `<p class="hint cd-tags">${c.tags.map(esc).join(" · ")}</p>` : ""}
      </div>
      <div class="cd-foot"><button class="btn" type="button" data-close>Zatvori</button><div class="cd-price" id="cd-price"></div></div>
    </div>`;
    const box = $("#cd-price");
    if (!SERVER && !WEB) box.innerHTML = '<span class="label">Cena na tržištu</span><span class="hint">Cena se vidi kad se aplikacija otvori prečicom.</span>';
    else if (PRICES) box.innerHTML = priceHTML(c);
    else {
      box.innerHTML = '<span class="label">Cena na tržištu</span><span class="hint">Učitavam cenu…</span>';
      loadPrices().then(() => { if (box.isConnected) box.innerHTML = priceHTML(c); })
        .catch(() => { if (box.isConnected) box.innerHTML = '<span class="label">Cena na tržištu</span><span class="hint">Cena trenutno nije dostupna.</span>'; });
    }
    dlg.showModal();
  }

  /* ============ slike bojnih polja ============ */
  // Riftcodex slike bojnih polja su položene, a riftbound.gg i većina TCGplayer slika uspravne (okrenute za 90° ulevo).
  // Zato se smer određuje po samoj slici: uspravna dobija klasu `side`, a styles.css je okrene kako treba na tom mestu.
  document.addEventListener("load", (e) => {
    const im = e.target; if (im.tagName !== "IMG" || !im.closest(".slot.land, .tile.land, .cd.land")) return;
    im.classList.toggle("side", im.naturalHeight > im.naturalWidth);
  }, true);
  document.addEventListener("error", (e) => {
    const im = e.target; if (im.tagName !== "IMG") return;
    const alt = IMG_ALT.get(im.src); if (alt) { e.stopPropagation(); im.src = alt; } // pre onerror-a koji uklanja sliku
  }, true);

  /* ============ događaji ============ */
  document.addEventListener("click", async (e) => {
    const t = e.target.closest("button,[data-open],[data-tab]"); if (!t) return;
    if (t.dataset.tab) { e.preventDefault(); state.tab = t.dataset.tab; store.set(K_TAB, state.tab); if (DB.length) render(); return; }
    if (t.dataset.kup) { prodChange(t.dataset.kup, +t.dataset.kd); renderProducts(); return; }
    if (t.dataset.kupAdd) { prodAddCards(t.dataset.kupAdd, false); renderProducts(); return; }
    if (t.dataset.kupUndo) { if (prodUndo) { if (prodUndo.kup) prodChange(prodUndo.n, -1); else prodRemoveAdded(); } renderProducts(); return; }
    if (t.dataset.prodF) { state.prodF = t.dataset.prodF; renderProducts(); return; }
    if (t.dataset.cset) { state.cset = t.dataset.cset; state.crar = ""; state.climit = 60; renderCollector(); return; }
    if (t.id === "c-more") { state.climit += 60; renderCollector(); return; }
    // Albumi
    if (t.dataset.alb) { state.alb = +t.dataset.alb; state.spread = 0; state.albHi = -1; renderAlbums(); return; }
    if (t.dataset.spread) { state.spread = +t.dataset.spread; renderAlbums(); return; }
    if (t.id === "alb-prev" || t.id === "alb-next") { state.spread += t.id === "alb-next" ? 1 : -1; renderAlbums(); return; }
    if (t.dataset.albView) { state.albView = t.dataset.albView; renderAlbums(); return; }
    if (t.dataset.albRez) { const s = t.dataset.albRez, r = new Set(albPref.rez); r.has(s) ? r.delete(s) : r.add(s); albPref.rez = MAIN_SETS.filter((x) => r.has(x)); saveAlb(); state.albHi = -1; renderAlbums(); return; }
    if (t.dataset.albGo) { albGo(+t.dataset.albGo); return; }
    if (t.id === "alb-print") { window.print(); return; }
    if (t.id === "deck-print" || t.id === "deck-print-all") {
      const ranked = rankLegends(), locs = albLocMap(albumLayout());
      const list = t.id === "deck-print" ? ranked.filter((r) => r.l.code === state.legend) : ranked;
      printHTML(list.map((r) => deckPrintHTML(r.d, locs)).join(""));
      return;
    }
    if (t.dataset.leg) { state.legend = t.dataset.leg; renderDeck(); window.scrollTo({ top: 0 }); return; }
    if (t.dataset.dom) { state.dom.has(t.dataset.dom) ? state.dom.delete(t.dataset.dom) : state.dom.add(t.dataset.dom); state.limit = 120; renderColl(); return; }
    if (t.dataset.d) {
      changeQty(t.closest(".tile").dataset.code, +t.dataset.d);
      return;
    }
    if (t.dataset.cdD) { cardQty(+t.dataset.cdD); return; }
    if (t.dataset.open) { openCard(t.dataset.open); return; }
    if (t.dataset.findCard) { state.addQ = t.dataset.findCard; state.addSet = ""; state.addLimit = 30; state.tab = "add"; store.set(K_TAB, state.tab); render(); window.scrollTo({ top: 0, behavior: "smooth" }); return; }
    if (t.dataset.addCard) {
      const code = t.dataset.addCard;
      const input = document.querySelector(`[data-add-qty="${CSS.escape(code)}"]`);
      const qty = Math.floor(Number(input && input.value));
      if (!Number.isFinite(qty) || qty < 1 || qty > 99) { if (input) { input.focus(); input.setCustomValidity("Unesi broj od 1 do 99."); input.reportValidity(); input.setCustomValidity(""); } return; }
      COLL[code] = (COLL[code] || 0) + qty;
      saveColl();
      renderAddResults();
      if ($("#grid")) renderGrid();
      const msg = document.createElement("span"); msg.className = "add-confirm"; msg.textContent = `Dodato ${qty}×.`;
      const row = document.querySelector(`[data-add-row="${CSS.escape(code)}"]`);
      if (row) { const prev = row.querySelector(".add-confirm"); if (prev) prev.remove(); row.append(msg); }
      return;
    }
    if (t.id === "add-more") { state.addLimit += 30; renderAddResults(); return; }
    if (t.id === "imp-check") {
      IMPORT = parseImport(state.impText);
      $("#imp-preview").innerHTML = importHTML();
      $("#imp-msg").textContent = IMPORT.rows.length || IMPORT.bad.length ? "" : "Spisak je prazan.";
      return;
    }
    if (t.id === "imp-cancel") { IMPORT = null; $("#imp-preview").innerHTML = ""; $("#imp-msg").textContent = ""; return; }
    if (t.id === "imp-add" && IMPORT) {
      LAST_IMPORT = {};
      let total = 0;
      for (const { c, q } of IMPORT.rows) { COLL[c.code] = (COLL[c.code] || 0) + q; LAST_IMPORT[c.code] = q; total += q; }
      const n = IMPORT.rows.length;
      saveColl();
      IMPORT = null; state.impText = "";
      renderAddPage();
      $("#imp-msg").innerHTML = `Dodato ${total} ${kartaWord(total)} (${n} različitih). <button class="btn ghost" type="button" id="imp-undo">Poništi uvoz</button>`;
      return;
    }
    if (t.id === "imp-undo" && LAST_IMPORT) {
      for (const [code, q] of Object.entries(LAST_IMPORT)) { COLL[code] = Math.max(0, (COLL[code] || 0) - q); if (!COLL[code]) delete COLL[code]; }
      LAST_IMPORT = null;
      saveColl(); renderAddResults();
      $("#imp-msg").textContent = "Uvoz je poništen.";
      return;
    }
    if (t.id === "morebtn") { state.limit += 120; renderGrid(); return; }
    if (t.id === "sort-dir") { state.desc = !state.desc; saveSort(); state.limit = 120; renderGrid(); return; }
    if (t.id === "open-save") { fetch("/api/otvori-save", { method: "POST" }).catch(() => {}); return; }
    if (t.id === "bkcopy") { const ta = $("#bk"); try { await navigator.clipboard.writeText(ta.value); $("#bkmsg").textContent = "Kopirano."; } catch { ta.select(); $("#bkmsg").textContent = "Označeno - pritisni Ctrl+C."; } return; }
    if (t.id === "bkload") {
      try {
        const txt = $("#bk").value;
        let o = parseCsvBackup(txt); // CSV kopija (od 1.9.0) ili JSON
        if (!o) { o = JSON.parse(txt); if (typeof o !== "object" || !o || Array.isArray(o)) throw 0; }
        COLL = {}; for (const [k, v] of Object.entries(o)) if (+v > 0) COLL[k.toLowerCase()] = +v;
        saveColl(); $("#bkmsg").textContent = "Kolekcija učitana.";
      } catch { $("#bkmsg").textContent = "Tekst nije ispravna rezervna kopija."; }
      return;
    }
    if (t.id === "bkcsv") {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([csvText()], { type: "text/csv;charset=utf-8" }));
      a.download = `riftbound-kolekcija-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
      $("#bkmsg").textContent = "CSV fajl je u folderu Preuzimanja." + (PRICES ? "" : " (Bez cena - cene još nisu učitane.)");
      return;
    }
    if (t.id === "bkpick") { $("#bkfilein").click(); return; }
    if (t.id === "bkfile") {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([JSON.stringify(COLL, null, 1)], { type: "application/json" }));
      a.download = `riftbound-kolekcija-${new Date().toISOString().slice(0, 10)}.json`; a.click();
      $("#bkmsg").textContent = "Fajl je u folderu Preuzimanja.";
      return;
    }
    if (t.id === "reseed") {
      if (t.dataset.sure) { COLL = seedCollection(); saveColl(); $("#rsmsg").textContent = "Kolekcija je vraćena na osnovne špilove."; delete t.dataset.sure; t.textContent = "Vrati kolekciju na osnovne špilove"; }
      else { t.dataset.sure = 1; t.textContent = "Sigurno? Klikni ponovo"; $("#rsmsg").textContent = "Ovo briše ručne izmene kolekcije."; }
      return;
    }
    if (t.id === "refresh") {
      $("#rsmsg").textContent = "Osvežavam…";
      try { RC = await loadDB(true); indexAll(); saveColl(); $("#rsmsg").textContent = `Baza je osvežena: ${DB.length} karata.`; }
      catch (err) { $("#rsmsg").textContent = "Ne mogu da dohvatim bazu: " + err.message; }
    }
  });
  document.addEventListener("input", (e) => {
    if (e.target.id === "q") { state.q = e.target.value; state.limit = 120; renderGrid(); }
    else if (e.target.id === "add-q") { state.addQ = e.target.value; state.addLimit = 30; renderAddResults(); }
    else if (e.target.id === "alb-q") { state.albQ = e.target.value; const h = $("#alb-hits"); if (h && ALB_L) h.innerHTML = albSearchHTML(ALB_L); }
    else if (e.target.id === "imp-text") { state.impText = e.target.value; if (IMPORT) { IMPORT = null; $("#imp-preview").innerHTML = ""; } }
  });
  document.addEventListener("change", (e) => {
    const id = e.target.id;
    if (id === "bkfilein") { // fajl ide u polje, a učitava se tek na „Učitaj iz teksta“ (da se vidi šta se učitava)
      const f = e.target.files[0]; if (!f) return;
      f.text().then((txt) => { $("#bk").value = txt; $("#bkmsg").textContent = `Fajl „${f.name}“ je u polju iznad. Proveri pa klikni „Učitaj iz teksta“ - to zamenjuje celu kolekciju.`; });
      e.target.value = ""; return;
    }
    if (id === "add-set") { state.addSet = e.target.value; state.addLimit = 30; renderAddResults(); return; }
    if (id === "alb-m" || id === "alb-nova" || id === "alb-n") { if (id === "alb-m") albPref.m = e.target.value; else if (id === "alb-n") albPref.n = +e.target.value; else albPref.nova = e.target.checked; saveAlb(); state.albHi = -1; renderAlbums(); return; }
    if (id === "c-sort" || id === "c-rar") { state[id === "c-sort" ? "csort" : "crar"] = e.target.value; state.climit = 60; renderCollector(); return; }
    if (id === "mine") state.mine = e.target.checked;
    else if (id === "type") state.type = e.target.value;
    else if (id === "set") state.set = e.target.value;
    else if (id === "sort") { state.sort = e.target.value; state.desc = SORTS[state.sort].desc; saveSort(); }
    else return;
    state.limit = 120; renderGrid();
  });

  // Albumi: strelice levo/desno listaju strane (kad se ne kuca u polje)
  document.addEventListener("keydown", (e) => {
    if (state.tab !== "album" || state.albView !== "album" || e.altKey || e.ctrlKey || e.metaKey || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) || document.querySelector("dialog[open]")) return;
    const b = e.key === "ArrowRight" ? $("#alb-next") : e.key === "ArrowLeft" ? $("#alb-prev") : null;
    if (b && !b.disabled) { e.preventDefault(); b.click(); }
  });

  /* ============ start ============ */
  (async () => {
    document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("active", b.dataset.tab === state.tab));
    let saved = store.get(K_COLL);
    const srv = await serverLoad();
    // folder save ima prednost, osim kad je u pregledaču novije stanje koje nije stiglo do servera (server nije radio)
    const localNewer = saved && (store.get(K_COLL_T) || 0) > (srv?.t || 0) + 2000;
    if (srv && srv.kolekcija && typeof srv.kolekcija === "object" && !localNewer) saved = srv.kolekcija;
    if (saved && typeof saved === "object") COLL = saved;
    // kupljeni proizvodi: fajl u folderu save ima prednost
    prodLoad(SERVER ? await fetch("/api/proizvodi", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null) : null);
    if (SERVER || WEB) loadPrices().then(() => { // dopunske karte stižu sa cenama
      if (!RC.length || !(PRICES.karte || []).length || EXTRA_N) return;
      indexAll();
      if (EXTRA_N && DB.length && !$("#status")) { checkSeeds(); render(); }
    }, () => {});
    try { RC = await loadDB(false); if (PRICES) indexAll(); else indexDB(RC); }
    catch (err) {
      $("#status").innerHTML = `<p class="err">Ne mogu da učitam bazu karata sa riftcodex.com (${esc(err.message)}).</p><p class="hint">Proveri internet vezu pa osveži stranicu.</p>`;
      return;
    }
    if (!saved || !Object.keys(saved).length) { COLL = NOSEED ? {} : seedCollection(); saveColl(); }
    else {
      checkSeeds();
      if (SERVER && (!srv.kolekcija || localNewer)) saveColl(); // kolekcija iz pregledača ide u folder save
      else store.set(K_COLL, COLL);
    }
    render();
  })();
})();
