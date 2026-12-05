// F1 uživo: zvanični F1 live timing (livetiming.formula1.com, SignalR Core preko WebSocket-a), bez ključa.
// HTTP zahtevi ka njemu nemaju CORS, ali WebSocket radi direktno iz pregledača. Telemetrija i GPS pozicije
// (CarData.z, Position.z) traže F1 TV pretplatu i ne koriste se. Prvi odgovor na Subscribe je celo trenutno
// stanje, a posle stižu samo izmene ("feed") koje se spajaju u to stanje (merge).
(() => {
  const { esc, fmt } = SC;
  const WS_URL = "wss://livetiming.formula1.com/signalrcore";
  const RS = "\x1e";
  const TOPICS = ["SessionInfo", "SessionStatus", "TimingData", "TimingAppData", "DriverList", "LapCount",
    "TrackStatus", "RaceControlMessages", "ExtrapolatedClock"];

  let ws = null, state = null, conn = "idle", retry = 0, pingTimer = null, finished = false, dirty = false, idleSince = 0;
  let stateAt = 0, lastMsgAt = 0;
  const views = new Set();   // { el, compact }
  const waiters = [];        // čekaju prvo stanje (SC.f1live.snapshot)

  // Izmene stižu kao delimični objekti; liste kao {"3": {...}} (indeks → izmena).
  function merge(t, p) {
    if (p === null || typeof p !== "object" || Array.isArray(p)) return p;
    if (t === null || typeof t !== "object") t = {};
    for (const [k, v] of Object.entries(p)) {
      if (k === "_deleted") { for (const d of v) delete t[d]; continue; }
      const key = Array.isArray(t) ? +k : k;
      t[key] = merge(t[key], v);
    }
    return t;
  }

  function connect() {
    if (ws && ws.readyState <= 1) return;
    conn = state ? "reconnecting" : "connecting";
    finished = false;
    dirty = true;
    try { ws = new WebSocket(WS_URL); } catch { conn = "error"; return; }
    lastMsgAt = Date.now();
    ws.onopen = () => {
      ws.send(JSON.stringify({ protocol: "json", version: 1 }) + RS);
      ws.send(JSON.stringify({ type: 1, target: "Subscribe", arguments: [TOPICS], invocationId: "0" }) + RS);
      clearInterval(pingTimer);
      pingTimer = setInterval(() => ws?.readyState === 1 && ws.send(JSON.stringify({ type: 6 }) + RS), 15000);
    };
    ws.onmessage = (ev) => {
      lastMsgAt = Date.now();
      for (const part of String(ev.data).split(RS)) {
        if (!part) continue;
        const m = JSON.parse(part);
        if (m.type === 3 && m.invocationId === "0") {
          state = m.result || {};
          stateAt = Date.now();
          conn = "open";
          retry = 0;
          waiters.splice(0).forEach((w) => w(state));
          // Ako nijedna sesija ne traje, stanje je konačno - veza nije potrebna. Sesija koja tek treba da počne
          // („Inactive“, npr. pola sata pre trke) drži vezu otvorenu da poredak i mapa krenu čim počne.
          if (!isRunning() && sessionStatus() !== "Inactive") { finished = true; ws.close(); }
        } else if (m.type === 1 && Array.isArray(m.arguments) && state) {
          const [topic, data] = m.arguments;
          if (topic === "TimingData") { try { noteSegments(data); } catch {} }
          if (typeof topic === "string") state[topic] = merge(state[topic], data);
        } else if (m.type === 7) {
          conn = "error";
        }
        dirty = true;
      }
    };
    ws.onerror = () => {};
    ws.onclose = () => {
      clearInterval(pingTimer);
      ws = null;
      dirty = true;
      if (finished || !views.size) { conn = state ? "closed" : "idle"; return; }
      conn = "reconnecting";
      setTimeout(() => views.size && connect(), Math.min(30000, 2000 * 2 ** retry++));
    };
  }

  // ------------------------------------------------------------ položaj na stazi (za mapu)
  // Pravi GPS položaji (Position.z) traže F1 TV, ali TimingData javlja svaki pređeni mini-sektor
  // (Sectors[s].Segments[i].Status ≠ 0, ~23 po krugu). Iz toga:
  // - granice mini-sektora (udeo VREMENA kruga, kao `trackPositionTime` obrisa) se uče iz punih krugova
  //   svih bolida (medijana); dok se ne nauče, sektor se deli po vremenima sektora, mini-sektori jednako;
  // - brzina bolida = pređeni deo kruga kroz vreme u poslednjih ~20 s (sama prati safety car i boks);
  // - prikaz (disp) ide glatko ka proceni i nikad unazad: greška se ispravlja postepeno (~1,2 s).
  const prog = {};   // broj vozača → { k, laps, at, hist: [[laps, k, at]], lapStart, times: {k: at} }
  const disp = {};   // broj vozača → { p: prikazani pređeni krugovi (neprekidno), t }
  let segN = 0, learnObs = [], bestLapMs = Infinity;
  const items = (o) => (Array.isArray(o) ? o.map((v, i) => [String(i), v]) : Object.entries(o || {}));
  function segCounts() {
    for (const l of Object.values(state?.TimingData?.Lines || {})) {
      const c = items(l.Sectors).map(([, s]) => items(s?.Segments).length);
      if (c.length && c.every((n) => n > 0)) return c;
    }
    return null;
  }
  function noteSegments(data) {
    const counts = segCounts();
    if (!counts) return;
    const N = counts.reduce((a, b) => a + b, 0);
    if (N !== segN) { segN = N; learnObs = Array.from({ length: N }, () => []); bestLapMs = Infinity; for (const k in prog) delete prog[k]; }
    const off = counts.map((_, s) => counts.slice(0, s).reduce((a, b) => a + b, 0));
    const now = Date.now();
    for (const [num, l] of Object.entries(data?.Lines || {})) {
      const set = [];
      for (const [s, sec] of items(l?.Sectors)) for (const [i, seg] of items(sec?.Segments)) if (seg?.Status) set.push(off[+s] + +i);
      if (!set.length) continue;
      const p = prog[num];
      if (!p) { prog[num] = { k: Math.max(...set), laps: 0, at: now, hist: [], lapStart: 0, times: {} }; continue; }
      // Najdalji mini-sektor ispred trenutnog (do pola kruga); stari statusi iz prošlog kruga se preskaču.
      let best = -1, bd = 0;
      for (const j of set) { const d = (j - p.k + N) % N; if (d > 0 && d <= N / 2 && d > bd) { bd = d; best = j; } }
      if (best < 0 && now - p.at > 60000) { p.k = Math.max(...set); p.at = now; p.hist = []; p.lapStart = 0; p.times = {}; continue; }   // posle prekida veze
      if (best < 0) continue;
      if (best < p.k) p.laps++;
      p.k = best; p.at = now;
      p.hist.push([p.laps, best, now]);
      if (p.hist.length > 12) p.hist.shift();
      p.times[best] = now;
      if (best === N - 1) {   // ciljna linija: pun krug → nauči granice
        const dur = now - p.lapStart;
        if (p.lapStart && dur > 20000) {
          const got = Object.keys(p.times).length;
          if (dur < bestLapMs * 1.12 && got >= N * 0.7) {
            for (const [k, at] of Object.entries(p.times)) {
              if (+k < N - 1 && at > p.lapStart) { const o = learnObs[+k]; o.push((at - p.lapStart) / dur); if (o.length > 40) o.shift(); }
            }
          }
          bestLapMs = Math.min(bestLapMs, dur);
        }
        p.lapStart = now; p.times = {};
      }
    }
  }
  const secs = (v) => {
    const m = String(v || "").match(/^(?:(\d+):)?(\d+(?:\.\d+)?)$/);
    return m ? (+m[1] || 0) * 60 + +m[2] : 0;
  };
  const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };

  // Granice: B[j] = udeo kruga na kraju (j-1)-og mini-sektora; B[0] = 0, B[N] = 1 (ciljna linija).
  function bounds(counts, lines) {
    const N = counts.reduce((a, b) => a + b, 0);
    let share = counts.map((c) => c / N);
    for (const l of lines) {   // prva procena: vremena sektora nekog bolida
      const st = items(l.Sectors).map(([, s]) => secs(s?.Value));
      const tot = st.reduce((a, b) => a + b, 0);
      if (st.length === counts.length && st.every((v) => v > 0)) { share = st.map((v) => v / tot); break; }
    }
    const B = [0];
    counts.forEach((c, s) => { for (let i = 0; i < c; i++) B.push(B.at(-1) + share[s] / c); });
    B[N] = 1;
    if (segN === N) for (let k = 0; k < N - 1; k++) if (learnObs[k]?.length >= 3) B[k + 1] = median(learnObs[k]);
    for (let j = 1; j < N; j++) B[j] = Math.min(Math.max(B[j], B[j - 1] + 0.003), 1 - (N - j) * 0.003);
    return B;
  }

  // Bolidi za mapu: `frac` = udeo kruga (0-1) za ovaj trenutak; poziva se u svakoj sličici.
  function track() {
    const si = state?.SessionInfo;
    if (!si) return null;
    const counts = segCounts();
    const N = counts ? counts.reduce((a, b) => a + b, 0) : 0;
    const running = isRunning();
    const now = Date.now();
    const lines = Object.entries(state.TimingData?.Lines || {});
    const B = N ? bounds(counts, lines.map(([, l]) => l)) : null;
    const P = (laps, k) => laps + B[k + 1];
    const cars = lines.map(([num, l]) => {
      const d = state.DriverList?.[num] || {};
      let frac = null;
      if (N) {
        let p = prog[num];
        if (!p) {   // pre prve izmene: poslednji mini-sektor sa statusom u stanju, bez kretanja
          let k = -1, g = 0;
          for (const [, sec] of items(l.Sectors)) for (const [, seg] of items(sec?.Segments)) { if (seg?.Status) k = g; g++; }
          p = { k: Math.max(k, 0), laps: 0, at: 0, hist: [] };
        }
        const lap = (secs(l.LastLapTime?.Value) || 95) * 1000;
        const moving = running && p.at && !l.Retired && !l.Stopped;
        // Brzina (krugova po ms) iz prolazaka u poslednjih ~20 s, inače iz poslednjeg kruga.
        let rate = 1 / lap;
        const last = p.hist.at(-1);
        const old = last && p.hist.find((h) => last[2] - h[2] <= 20000 && last[2] - h[2] >= 2500);
        if (old) rate = (P(last[0], last[1]) - P(old[0], old[1])) / (last[2] - old[2]);
        rate = moving ? Math.min(Math.max(rate, 0), 1 / 45000) : 0;
        if (moving && now - p.at > 25000) rate = 0;   // dugo bez vesti (stao, kvar)
        const nk = (p.k + 1) % N;
        const span = B[nk + 1] - B[nk];
        const target = P(p.laps, p.k) + Math.min((now - (p.at || now)) * rate, span * 1.25);
        let s = disp[num];
        if (!s || Math.abs(target - s.p) > 0.08) s = disp[num] = { p: target, t: now };   // prvi put ili veliki skok
        else {
          const dt = Math.min(now - s.t, 1000);
          const step = rate * dt + (target - (s.p + rate * dt)) * (1 - Math.exp(-dt / 1200));
          s.p += Math.max(step, 0);   // nikad unazad
          s.t = now;
        }
        frac = ((s.p % 1) + 1) % 1;
      }
      return {
        num, tla: d.Tla || num, color: d.TeamColour ? `#${d.TeamColour}` : "#888", pos: +l.Position || 99,
        frac, pit: !!(l.InPit || l.PitOut), out: !!(l.Retired || l.Stopped || l.KnockedOut),
      };
    });
    return {
      key: si.Meeting?.Circuit?.Key, year: String(si.StartDate || "").slice(0, 4) || String(new Date().getFullYear()),
      name: si.Meeting?.Circuit?.ShortName || "", session: SESSION_NAMES[si.Name] || si.Name || "", running, cars,
      learned: N ? learnObs.filter((o) => o.length >= 3).length / (N - 1) : 0,
    };
  }

  const sessionStatus = () => state?.SessionStatus?.Status || state?.SessionInfo?.SessionStatus || "";
  const isRunning = () => ["Started", "Aborted"].includes(sessionStatus());

  // ------------------------------------------------------------ prikaz
  const SESSION_NAMES = { Race: "Trka", Qualifying: "Kvalifikacije", Sprint: "Sprint", "Sprint Qualifying": "Sprint kvalifikacije",
    "Sprint Shootout": "Sprint kvalifikacije", "Practice 1": "Trening 1", "Practice 2": "Trening 2", "Practice 3": "Trening 3" };
  const STATUS = {
    Started: ["UŽIVO", "live"], Aborted: ["Prekinuto", "warn"], Inactive: ["Nije počelo", ""],
    Finished: ["Završeno", ""], Finalised: ["Završeno", ""], Ends: ["Završeno", ""],
  };
  const TRACK = {
    1: ["Zelena - staza čista", "ok"], 2: ["Žuta zastava", "yellow"], 4: ["Sigurnosni automobil", "yellow"],
    5: ["Crvena zastava", "red"], 6: ["Virtuelni sigurnosni automobil", "yellow"], 7: ["VSC se završava", "yellow"],
  };
  const TYRES = { SOFT: ["S", "#e10600"], MEDIUM: ["M", "#f5c400"], HARD: ["H", "#e8e8e8"], INTERMEDIATE: ["I", "#3fae49"], WET: ["W", "#2d7dd2"] };

  function gap(v) {
    if (v == null || v === "") return "";
    const s = String(v);
    if (/^LAP/i.test(s)) return "Vodi";
    const m = s.match(/^(\d+)\s*L$/i);
    if (m) return `+${m[1]} ${+m[1] === 1 ? "krug" : "kruga"}`;
    return s;
  }

  function clockText() {
    const c = state?.ExtrapolatedClock;
    if (!c?.Remaining) return "";
    let [h, m, s] = c.Remaining.split(":").map(Number);
    let left = h * 3600 + m * 60 + s;
    if (c.Extrapolating && c.Utc) left = Math.max(0, left - Math.floor((Date.now() - Date.parse(c.Utc)) / 1000));
    const hh = Math.floor(left / 3600), mm = Math.floor((left % 3600) / 60), ss = left % 60;
    return `${hh ? `${hh}:` : ""}${String(mm).padStart(hh ? 2 : 1, "0")}:${String(ss).padStart(2, "0")}`;
  }

  function rows(s = state) {
    const lines = s?.TimingData?.Lines || {};
    const drivers = s?.DriverList || {};
    const app = s?.TimingAppData?.Lines || {};
    return Object.entries(lines)
      .map(([num, l]) => {
        const d = drivers[num] || {};
        const stints = Object.values(app[num]?.Stints || {});
        const tyre = stints.at(-1);
        return { num, l, d, tyre };
      })
      .filter((r) => r.l.Position)
      .sort((a, b) => +a.l.Position - +b.l.Position);
  }

  function driverCell(r) {
    const color = r.d.TeamColour ? `#${r.d.TeamColour}` : "var(--muted)";
    return `<span class="team-c live-drv"><i style="background:${esc(color)}"></i><b>${esc(r.d.Tla || r.num)}</b><span class="n-full">${esc(r.d.LastName || r.d.FullName || "")}</span></span>`;
  }

  function lapTime(t) {
    if (!t?.Value) return "";
    const cls = t.OverallFastest ? "lt-best" : t.PersonalFastest ? "lt-pb" : "";
    return `<span class="${cls}">${esc(t.Value)}</span>`;
  }

  function tyreCell(t) {
    if (!t?.Compound) return "";
    const [ch, col] = TYRES[t.Compound] || ["?", "var(--muted)"];
    return `<span class="tyre" style="--ty:${col}" title="${esc(t.Compound)}${t.New === "true" || t.New === true ? ", nove" : ""}">${ch}</span><small class="muted">${esc(t.TotalLaps ?? "")}</small>`;
  }

  function statusFor(l) {
    if (l.Retired) return `<span class="tag">Odustao</span>`;
    if (l.Stopped) return `<span class="tag">Stao</span>`;
    if (l.InPit) return `<span class="tag tag-pit">Boks</span>`;
    if (l.PitOut) return `<span class="tag tag-pit">Iz boksa</span>`;
    return "";
  }

  function header(compact) {
    const si = state.SessionInfo || {};
    const [stText, stCls] = STATUS[sessionStatus()] || [sessionStatus() || "-", ""];
    const name = SESSION_NAMES[si.Name] || si.Name || "";
    const lap = state.LapCount?.CurrentLap ? `Krug ${state.LapCount.CurrentLap} / ${state.LapCount.TotalLaps}` : "";
    const clock = !lap && isRunning() ? clockText() : "";
    const [trText, trCls] = TRACK[state.TrackStatus?.Status] || [state.TrackStatus?.Message || "", ""];
    const late = ws && isRunning() ? Math.round((Date.now() - lastMsgAt) / 1000) : 0;
    const conn2 = conn === "reconnecting" || conn === "connecting" ? `<span class="muted">· ponovo se povezujem…</span>`
      : late >= 8 ? `<span class="muted">· podaci od pre ${late} s</span>` : "";
    return `<div class="live-head${compact ? " compact" : ""}">
      <span class="live-badge ${stCls}">${stCls === "live" ? `<span class="live-dot"></span>` : ""}${esc(stText)}</span>
      <b>${esc(si.Meeting?.Name || "")}</b><span class="muted">${esc(name)}</span>
      ${lap ? `<span class="live-lap">${esc(lap)}</span>` : ""}${clock ? `<span class="live-lap">Preostalo ${esc(clock)}</span>` : ""}
      ${isRunning() && trText ? `<span class="track ${trCls}">${esc(trText)}</span>` : ""}${conn2}
    </div>`;
  }

  function fullHtml() {
    const rs = rows();
    const race = /Race|Sprint$/.test(state.SessionInfo?.Type || "") || !!state.LapCount;
    const body = rs.map((r) => {
      const l = r.l;
      const g = race ? gap(l.GapToLeader) : gap(l.TimeDiffToFastest) || (l.Position === "1" ? "Najbrži" : "");
      const iv = race ? gap(l.IntervalToPositionAhead?.Value) : gap(l.TimeDiffToPositionAhead);
      return `<tr class="${l.KnockedOut || l.Retired ? "out" : ""}${+l.Position <= 3 ? " podium" : ""}">
        <td class="num">${esc(l.Position)}</td><td>${driverCell(r)} ${statusFor(l)}</td>
        <td class="hide-sm muted">${esc(r.d.TeamName || "")}</td>
        <td class="num">${esc(g)}</td><td class="num hide-sm">${esc(iv === "Vodi" ? "" : iv)}</td>
        <td class="num hide-sm">${esc(l.NumberOfLaps ?? "")}</td>
        <td class="num">${lapTime(l.LastLapTime)}</td><td class="num hide-sm">${lapTime(l.BestLapTime)}</td>
        <td class="tyre-col">${tyreCell(r.tyre)}</td><td class="num hide-sm">${esc(l.NumberOfPitStops ?? "")}</td>
      </tr>`;
    }).join("");
    const msgs = Object.values(state.RaceControlMessages?.Messages || {}).slice(-6).reverse();
    return header(false) +
      `<div class="tbl-wrap"><table class="st live-tbl"><thead><tr>
        <th class="num">Poz.</th><th>Vozač</th><th class="hide-sm">Tim</th><th class="num">${race ? "Razmak" : "Zaostatak"}</th>
        <th class="num hide-sm">Interval</th><th class="num hide-sm" title="Završenih krugova">Krugova</th><th class="num">Poslednji</th>
        <th class="num hide-sm">Najbolji</th><th>Guma</th><th class="num hide-sm" title="Broj zaustavljanja u boksu">Boks</th>
      </tr></thead><tbody>${body}</tbody></table></div>` +
      (msgs.length ? `<section class="card rc"><h3>Poruke sudija <small>(engleski)</small></h3><ul>${msgs.map((m) =>
        `<li><span class="muted">${m.Lap ? `Krug ${esc(m.Lap)} · ` : ""}${m.Utc ? esc(fmt.time.format(new Date(m.Utc + (/Z$/.test(m.Utc) ? "" : "Z")))) : ""}</span> ${esc(m.Message)}</li>`).join("")}</ul></section>` : "") +
      `<p class="hint live-note"><span class="lt-best">ljubičasto</span> = najbrži krug sesije, <span class="lt-pb">zeleno</span> = lični najbolji. Izvor: zvanični F1 live timing - može biti nekoliko sekundi ispred TV prenosa.</p>`;
  }

  function compactHtml() {
    const rs = rows().slice(0, 5);
    const race = !!state.LapCount;
    return header(true) + `<ol class="podium-list live-top">${rs.map((r) => {
      const g = race ? gap(r.l.GapToLeader) : gap(r.l.TimeDiffToFastest);
      return `<li>${driverCell(r)} <span class="muted">${esc(g === "Vodi" ? "" : g)}</span></li>`;
    }).join("")}</ol><a href="#/f1/uzivo">Prati uživo ›</a>`;
  }

  function viewHtml(compact) {
    if (!state) {
      if (conn === "error") return `<p class="empty">Ne mogu da se povežem na F1 live timing. Proveri internet vezu.</p>`;
      return `<div class="loading"><span class="spinner"></span>Povezujem se na F1 live timing…</div>`;
    }
    if (!rows().length) return header(compact) + `<p class="empty">Još nema podataka o vremenima za ovu sesiju.</p>`;
    const note = sessionStatus() === "Inactive" ? `<p class="hint">Sesija još nije počela - poredak i mapa kreću sami čim počne.</p>`
      : !isRunning() ? `<p class="hint">Nijedna sesija trenutno ne traje - prikazano je stanje na kraju poslednje sesije.</p>` : "";
    return (compact ? "" : note) + (compact ? compactHtml() : fullHtml());
  }

  // Čuvar veze: tokom sesije F1 šalje nešto svake sekunde (i server ping na 15 s). Ako ništa ne stigne
  // `limit` ms, veza je „zamrla“ bez zatvaranja (prekid mreže, uspavan računar, Edge usporio tajmere
  // umanjenog prozora pa ping kasni i server odustane) - napusti je i odmah otvori novu (stiže celo stanje).
  const live = () => isRunning() || sessionStatus() === "Inactive";
  function watchdog(limit) {
    if (!views.size || finished) return;
    const silent = Date.now() - lastMsgAt;
    if (ws && silent > limit && (live() || !state)) {
      const old = ws;
      old.onclose = old.onmessage = old.onerror = null;
      try { old.close(); } catch {}
      ws = null; clearInterval(pingTimer);
      dirty = true;
      connect();
    } else if (!ws && state && live() && silent > limit) {
      connect();   // čeka ponovno povezivanje koje je tajmer u pozadini odložio
    }
  }
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { watchdog(8000); dirty = true; } });
  window.addEventListener("online", () => watchdog(0));

  // Prikaz se osvežava najviše jednom u sekundi (i svake sekunde dok teče sat sesije).
  setInterval(() => {
    watchdog(20000);
    for (const v of views) if (!v.el.isConnected) views.delete(v);
    if (!views.size) {
      if (ws && !idleSince) idleSince = Date.now();
      if (ws && Date.now() - idleSince > 20000) { finished = true; ws.close(); }   // niko ne gleda - zatvori vezu
      return;
    }
    idleSince = 0;
    if (state?.ExtrapolatedClock?.Extrapolating && isRunning()) dirty = true;
    if (ws && isRunning() && Date.now() - lastMsgAt >= 8000) dirty = true;   // natpis „podaci od pre X s“
    if (!dirty) return;
    dirty = false;
    for (const v of views) v.el.innerHTML = viewHtml(v.compact);
  }, 1000);

  // Konačan poredak završene trke iz poslednjeg stanja F1 toka (nezvaničan rezultat dok Jolpica ne objavi zvanični).
  // Vraća null ako poslednja sesija nije trka koja počinje u `start` (±36 h) ili ako još nije završena.
  function classification(s, start) {
    const si = s?.SessionInfo;
    if (!si || si.Name !== "Race" || !si.StartDate) return null;
    const [oh, om] = String(si.GmtOffset || "0:0").split(":").map(Number);
    const startUtc = Date.parse(si.StartDate + "Z") - ((oh || 0) * 60 + Math.sign(oh || 1) * (om || 0)) * 60e3;
    if (Math.abs(startUtc - start) > 36 * 3600e3) return null;
    const st = s.SessionStatus?.Status || si.SessionStatus;
    if (!["Finished", "Finalised", "Ends"].includes(st)) return null;
    return rows(s).map((r) => ({
      pos: r.l.Position, code: r.d.Tla || r.num, name: [r.d.FirstName, r.d.LastName].filter(Boolean).join(" ") || r.d.FullName || "",
      team: r.d.TeamName || "", color: r.d.TeamColour ? `#${r.d.TeamColour}` : "",
      laps: r.l.NumberOfLaps ?? "",
      gap: r.l.Retired ? "Odustao" : r.l.Stopped ? "Stao" : r.l.Position === "1" ? "" : gap(r.l.GapToLeader),
    }));
  }

  // Kratak sažetak za karticu na početnoj strani: sesija, krug/vreme, prva tri.
  function summary(s) {
    if (!s?.SessionInfo) return null;
    const si = s.SessionInfo;
    const st = s.SessionStatus?.Status || si.SessionStatus || "";
    const race = !!s.LapCount;
    return {
      running: ["Started", "Aborted"].includes(st), aborted: st === "Aborted",
      session: SESSION_NAMES[si.Name] || si.Name || "", meeting: si.Meeting?.Name || "",
      lap: race && s.LapCount.CurrentLap ? { cur: +s.LapCount.CurrentLap, total: +s.LapCount.TotalLaps } : null,
      clock: !race && s === state ? clockText() : "",
      track: TRACK[s.TrackStatus?.Status]?.[0] || "",
      rows: rows(s).slice(0, 3).map((r) => ({
        pos: r.l.Position, code: r.d.Tla || r.num, color: r.d.TeamColour ? `#${r.d.TeamColour}` : "",
        gap: race ? gap(r.l.GapToLeader) : gap(r.l.TimeDiffToFastest) || (r.l.Position === "1" ? "Najbrži" : ""),
      })),
    };
  }

  SC.f1live = {
    classification, summary, track,
    // Trenutno stanje bez prikaza: koristi otvorenu vezu ili je kratko otvori (zatvara se sama ako sesija ne traje).
    snapshot() {
      if (state && (ws || Date.now() - stateAt < 60000)) return Promise.resolve(state);
      return new Promise((resolve) => {
        waiters.push(resolve);
        setTimeout(() => { const i = waiters.indexOf(resolve); if (i >= 0) { waiters.splice(i, 1); resolve(state); } }, 12000);
        if (!ws) connect();
      });
    },
    // Prikači pogled u element; veza se otvara po potrebi i zatvara kad ga niko ne gleda.
    mount(el, { compact = false } = {}) {
      for (const v of views) if (v.el === el) views.delete(v);
      views.add({ el, compact });
      el.innerHTML = viewHtml(compact);
      if (!ws && (!finished || !state || isRunning() || Date.now() - (SC.f1live.lastConnect || 0) > 60000)) {
        SC.f1live.lastConnect = Date.now();
        connect();
      }
      return { live: isRunning() };
    },
  };
})();
