"use strict";

const CFG = window.DIENSTPLAN_CONFIG;
const TZ = CFG.timeZone;
// "email" nur, damit Google das richtige Konto ohne Nachfrage wählen kann (login_hint)
const SCOPE = "https://www.googleapis.com/auth/calendar.events email";
const API = "https://www.googleapis.com/calendar/v3/calendars/" + encodeURIComponent(CFG.calendarId);
const DEMO = !CFG.clientId || new URLSearchParams(location.search).has("demo");
const DEMO_MSG = "Demo-Modus: Schichten werden nur auf diesem Gerät gespeichert, nicht im Google Kalender.";

// Die Schichten. Standardwerte passen zu den bestehenden Terminen im Kalender.
// In den Einstellungen lassen sich Titel und Zeiten ändern (gespeichert auf dem Gerät).
const DEFAULT_SHIFTS = {
  frueh:  { label: "Früh",   title: "Frühdienst Sandra",  start: "06:30", end: "14:00", cls: "frueh", color: "#4ad3db", codes: "F, FD, Früh, Frühdienst" },
  spaet:  { label: "Spät",   title: "Spätdienst Sandra",  start: "12:30", end: "20:15", cls: "spaet", color: "#f18dbf", codes: "S, SD, Spät, Spätdienst" },
  nacht:  { label: "Nacht",  title: "Nachtdienst Sandra", start: "19:45", end: "06:45", cls: "nacht", color: "#00ae57", codes: "N, ND, Nacht, Nachtdienst" },
  urlaub: { label: "Urlaub", title: "Urlaub Sandra",      allDay: true, cls: "urlaub", color: "#f5c400", codes: "U, UL, Url, Urlaub" },
  fb:     { label: "FB",     title: "Fortbildung Sandra (FB)", allDay: true, cls: "fb", color: "#0e8f99", codes: "FB, Fortbildung" },
};
// Dienstwochenenden: jedes zweite Wochenende, gerechnet ab diesem Samstag (aus dem Kalender: 21./22.11.2026)
const DEFAULT_WEEKEND = { on: true, anchor: "2026-11-21" };
let WEEKEND = { ...DEFAULT_WEEKEND };
const SHIFTS = {};
let PLAN_NAME = "Sandra";
const SETTINGS_NAME = () => PLAN_NAME;
function loadSettings() {
  let saved = {};
  try {
    const all = JSON.parse(localStorage.getItem("dp_settings") || "{}");
    saved = all.shifts || {};
    PLAN_NAME = all.name || "Sandra";
    WEEKEND = { ...DEFAULT_WEEKEND, ...(all.weekend || {}) };
  } catch (_) {}
  for (const [key, def] of Object.entries(DEFAULT_SHIFTS)) {
    const s = { ...def, ...(saved[key] || {}) };
    // Frühere Titel merken, damit alte Termine weiter erkannt werden
    s.knownTitles = [...new Set([s.title, def.title, ...((saved[key] && saved[key].oldTitles) || [])])];
    s.nextDay = !s.allDay && s.end <= s.start;
    SHIFTS[key] = s;
  }
  applyColors();
}

// Farbe → CSS-Variablen: kräftig (Knöpfe), hell (Hintergrund), dunkel (Schrift auf hell)
function applyColors() {
  const mix = (hex, other, t) => {
    const a = hex.match(/[0-9a-f]{2}/gi).map((x) => parseInt(x, 16));
    return "#" + a.map((v) => Math.round(v * (1 - t) + other * t).toString(16).padStart(2, "0")).join("");
  };
  const root = document.documentElement.style;
  for (const s of Object.values(SHIFTS)) {
    root.setProperty(`--${s.cls}`, s.color);
    root.setProperty(`--${s.cls}-bg`, mix(s.color, 255, 0.75));
    root.setProperty(`--${s.cls}-ink`, mix(s.color, 0, 0.55));
  }
}
loadSettings();
const WORK_SHIFTS = ["frueh", "spaet", "nacht"];
const MONTHS = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
const WEEKDAYS_LONG = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];

// ---------- Datum-Hilfen (alles als "JJJJ-MM-TT", gerechnet in UTC, damit Sommerzeit nicht stört) ----------
const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const parse = (s) => new Date(s + "T00:00:00Z");
const addDays = (s, n) => { const d = parse(s); d.setUTCDate(d.getUTCDate() + n); return ymd(d); };
const todayStr = () => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const prettyDate = (s) => { const d = parse(s); return `${WEEKDAYS_LONG[d.getUTCDay()]}, ${d.getUTCDate()}. ${MONTHS[d.getUTCMonth()]}`; };
const shortDate = (s) => { const d = parse(s); return `${d.getUTCDate()}.${d.getUTCMonth() + 1}.`; };

function shiftOf(ev) {
  const t = (ev.summary || "").trim();
  for (const [key, s] of Object.entries(SHIFTS)) if (s.knownTitles.includes(t)) return key;
  return null;
}

// ---------- Zustand ----------
const state = {
  year: 0, month: 0,           // angezeigter Monat (month: 0–11)
  events: [],                  // geladene Termine
  byDay: {},                   // "JJJJ-MM-TT" -> [{ev, key}]
  stamp: null,                 // gewählte Schicht im Schnell-Modus
  sheetDay: null,
  busy: false,
};

// ---------- Google-Anmeldung ----------
let tokenClient = null;
let pendingToken = null;

function savedToken() {
  try {
    const t = JSON.parse(localStorage.getItem("dp_token") || "null");
    if (t && t.expires > Date.now() + 60_000) return t.access_token;
  } catch (_) {}
  return null;
}

function storeToken(access_token, expiresIn) {
  localStorage.setItem("dp_token", JSON.stringify({ access_token, expires: Date.now() + expiresIn * 1000 }));
  localStorage.setItem("dp_connected", "1");
  sessionStorage.removeItem("dp_silent_tried");
  if (!localStorage.getItem("dp_hint")) {
    // E-Mail merken, damit Google künftig ohne Kontoauswahl anmeldet
    fetch("https://www.googleapis.com/oauth2/v3/userinfo", { headers: { Authorization: "Bearer " + access_token } })
      .then((r) => (r.ok ? r.json() : null)).then((u) => u && u.email && localStorage.setItem("dp_hint", u.email)).catch(() => {});
  }
}

// Rückkehr von der stillen Anmeldung (Weiterleitung): Token steht in der Adresse hinter #
function readRedirectToken() {
  if (!location.hash.includes("state=dp_silent")) return;
  const h = new URLSearchParams(location.hash.slice(1));
  history.replaceState(null, "", location.pathname + location.search);
  if (h.get("access_token")) storeToken(h.get("access_token"), +h.get("expires_in") || 3600);
}

// Stille Anmeldung per Weiterleitung: kein Fenster, kein Tippen, wenn Sandra bei Google angemeldet ist.
// Nur aktiv, wenn die Adresse der App bei Google als Weiterleitungs-URI eingetragen ist (config.js: silentRedirect).
function trySilentLogin() {
  if (DEMO || !CFG.silentRedirect || !localStorage.getItem("dp_connected") || sessionStorage.getItem("dp_silent_tried")) return false;
  sessionStorage.setItem("dp_silent_tried", "1");
  const q = new URLSearchParams({
    client_id: CFG.clientId,
    redirect_uri: location.origin + location.pathname,
    response_type: "token",
    scope: SCOPE,
    prompt: "none",
    include_granted_scopes: "true",
    state: "dp_silent",
  });
  const hint = localStorage.getItem("dp_hint");
  if (hint) q.set("login_hint", hint);
  location.replace("https://accounts.google.com/o/oauth2/v2/auth?" + q.toString());
  return true;
}

window.onGoogleLoaded = function () {
  if (DEMO || !window.google) return;
  tokenClient = google.accounts.oauth2.initTokenClient({
    client_id: CFG.clientId,
    scope: SCOPE,
    callback: (resp) => {
      const p = pendingToken; pendingToken = null;
      if (resp.error) { p && p.reject(new Error(resp.error)); return; }
      storeToken(resp.access_token, resp.expires_in);
      p && p.resolve(resp.access_token);
    },
    error_callback: (err) => { const p = pendingToken; pendingToken = null; p && p.reject(new Error(err.type || "popup")); },
  });
};

function requestToken() {
  return new Promise((resolve, reject) => {
    if (!tokenClient) { reject(new Error("Google ist noch nicht geladen")); return; }
    pendingToken = { resolve, reject };
    const opts = { prompt: localStorage.getItem("dp_connected") ? "" : "consent" };
    const hint = localStorage.getItem("dp_hint");
    if (hint) opts.login_hint = hint;
    tokenClient.requestAccessToken(opts);
  });
}

function showLogin(show) {
  document.getElementById("loginBox").hidden = !show;
}

async function connect() {
  try {
    await requestToken();
    showLogin(false);
    await loadMonth();
  } catch (e) {
    toast("Anmeldung hat nicht geklappt. Bitte nochmal versuchen.");
  }
}

// ---------- Kalender-Zugriff ----------
async function api(method, path, body) {
  if (DEMO) return demoApi(method, path, body);
  let token = savedToken();
  if (!token && method !== "GET" && tokenClient) {
    // beim Speichern: Anmeldung direkt nachholen (kurzes Google-Fenster, schließt sich selbst)
    try { token = await requestToken(); showLogin(false); } catch (_) {}
  }
  if (!token) { showLogin(true); throw new Error("login"); }
  const res = await fetch(API + path, {
    method,
    headers: { Authorization: "Bearer " + token, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401) { localStorage.removeItem("dp_token"); showLogin(true); throw new Error("login"); }
  if (!res.ok && res.status !== 410) throw new Error("Fehler " + res.status);
  return res.status === 204 || method === "DELETE" ? null : res.json();
}

function eventBody(key, day, untilDay) {
  const s = SHIFTS[key];
  if (s.allDay) {
    return {
      summary: s.title,
      start: { date: day },
      end: { date: addDays(untilDay || day, 1) },
      ...(key === "urlaub" ? { transparency: "transparent" } : {}),
      reminders: { useDefault: false },
    };
  }
  return {
    summary: s.title,
    start: { dateTime: `${day}T${s.start}:00`, timeZone: TZ },
    end: { dateTime: `${s.nextDay ? addDays(day, 1) : day}T${s.end}:00`, timeZone: TZ },
    reminders: { useDefault: false },
  };
}

async function loadMonth() {
  const first = `${state.year}-${pad(state.month + 1)}-01`;
  const gridStart = addDays(first, -((parse(first).getUTCDay() + 6) % 7));
  const gridEnd = addDays(gridStart, 42);
  const q = new URLSearchParams({
    timeMin: parse(addDays(gridStart, -1)).toISOString(),
    timeMax: parse(addDays(gridEnd, 1)).toISOString(),
    singleEvents: "true",
    maxResults: "2500",
    timeZone: TZ,
  });
  setBusy(true);
  try {
    const data = await api("GET", "/events?" + q.toString());
    state.events = (data.items || []).filter((e) => e.status !== "cancelled");
    banner(DEMO ? DEMO_MSG : null);
    if (!DEMO) try { localStorage.setItem(cacheKey(), JSON.stringify({ t: Date.now(), items: state.events })); } catch (_) {}
  } catch (e) {
    // ohne Anmeldung/Internet: zuletzt geladenen Stand zeigen
    const cached = readCache();
    if (cached) {
      state.events = cached.items;
      const t = new Date(cached.t);
      banner(`Gespeicherter Stand vom ${t.getDate()}.${t.getMonth() + 1}., ${pad(t.getHours())}:${pad(t.getMinutes())} Uhr. Zum Aktualisieren oben „Mit Google verbinden“.`);
    } else {
      state.events = [];
      if (e.message !== "login") banner("Kalender konnte nicht geladen werden. Internet da?");
    }
  } finally {
    setBusy(false);
    indexEvents();
    render();
  }
}

const cacheKey = () => `dp_cache_${state.year}-${pad(state.month + 1)}`;
function readCache() { try { return JSON.parse(localStorage.getItem(cacheKey()) || "null"); } catch (_) { return null; } }

function indexEvents() {
  state.byDay = {};
  for (const ev of state.events) {
    const key = shiftOf(ev);
    if (!key) continue;
    if (ev.start.date) {
      for (let d = ev.start.date; d < ev.end.date; d = addDays(d, 1)) (state.byDay[d] ||= []).push({ ev, key });
    } else {
      const d = ev.start.dateTime.slice(0, 10);
      (state.byDay[d] ||= []).push({ ev, key });
    }
  }
}

// Was an einem Tag ersetzt wird: Früh/Spät/Nacht und eine eintägige Fortbildung (Urlaub bleibt)
function replaceable(day) {
  return (state.byDay[day] || []).filter((x) => WORK_SHIFTS.includes(x.key) ||
    (x.key === "fb" && x.ev.start.date && x.ev.end.date === addDays(x.ev.start.date, 1)));
}

// Eine Schicht (oder FB) für einen Tag setzen. Was vorher an dem Tag stand, wird ersetzt.
async function setShift(day, key) {
  if (key === "fb" && (state.byDay[day] || []).some((x) => x.key === "fb")) return;
  const existing = replaceable(day);
  if (existing.length === 1 && existing[0].key === key) return;
  setBusy(true);
  try {
    for (const x of existing) await api("DELETE", "/events/" + encodeURIComponent(x.ev.id));
    const created = await api("POST", "/events", eventBody(key, day));
    state.events = state.events.filter((e) => !existing.some((x) => x.ev.id === e.id));
    state.events.push(created);
    indexEvents(); render();
    toast(`${SHIFTS[key].label} am ${shortDate(day)} eingetragen`);
  } catch (e) {
    if (e.message !== "login") toast("Speichern hat nicht geklappt");
    await loadMonth();
  } finally { setBusy(false); }
}

async function clearDay(day) {
  const existing = replaceable(day);
  if (!existing.length) return;
  await removeEvents(existing.map((x) => x.ev), `Schicht am ${shortDate(day)} gelöscht`);
}

async function removeEvents(evs, msg) {
  setBusy(true);
  try {
    for (const ev of evs) await api("DELETE", "/events/" + encodeURIComponent(ev.id));
    state.events = state.events.filter((e) => !evs.some((x) => x.id === e.id));
    indexEvents(); render();
    toast(msg);
  } catch (e) {
    if (e.message !== "login") toast("Löschen hat nicht geklappt");
    await loadMonth();
  } finally { setBusy(false); }
}

async function addAllDay(key, from, to) {
  if (to < from) { toast("Das Ende liegt vor dem Anfang"); return; }
  const label = SHIFTS[key].label;
  setBusy(true);
  try {
    const created = await api("POST", "/events", eventBody(key, from, to));
    state.events.push(created);
    indexEvents(); render();
    toast(from === to ? `${label} am ${shortDate(from)} eingetragen` : `${label} ${shortDate(from)} bis ${shortDate(to)} eingetragen`);
  } catch (e) {
    if (e.message !== "login") toast("Speichern hat nicht geklappt");
  } finally { setBusy(false); }
}

// ---------- Anzeige ----------
function render() {
  document.getElementById("monthLabel").textContent = `${MONTHS[state.month]} ${state.year}`;
  const first = `${state.year}-${pad(state.month + 1)}-01`;
  const gridStart = addDays(first, -((parse(first).getUTCDay() + 6) % 7));
  const today = todayStr();
  const grid = document.getElementById("grid");
  grid.innerHTML = "";
  const counts = { frueh: 0, spaet: 0, nacht: 0, urlaub: 0, fb: 0 };

  for (let i = 0; i < 42; i++) {
    const day = addDays(gridStart, i);
    const d = parse(day);
    const inMonth = d.getUTCMonth() === state.month;
    if (i >= 35 && !inMonth && i % 7 === 0) break; // keine leere sechste Zeile
    const cell = document.createElement("button");
    cell.className = "day" + (inMonth ? "" : " other") + (day === today ? " today" : "") + (d.getUTCDay() % 6 === 0 ? " weekend" : "");
    cell.dataset.day = day;
    const num = document.createElement("span");
    num.className = "num";
    num.textContent = d.getUTCDate();
    cell.appendChild(num);
    const entries = state.byDay[day] || [];
    const seen = new Set();
    for (const { key } of entries) {
      if (seen.has(key)) continue;
      seen.add(key);
      const tag = document.createElement("span");
      tag.className = "tag " + SHIFTS[key].cls;
      tag.textContent = SHIFTS[key].label;
      cell.appendChild(tag);
      if (inMonth) counts[key]++;
    }
    if (entries.length) cell.classList.add("has-" + entries[0].key);
    else if (isServiceWeekend(day)) {
      const tag = document.createElement("span");
      tag.className = "tag wedienst";
      tag.textContent = "Dienst";
      cell.appendChild(tag);
      cell.classList.add("has-wedienst");
    }
    cell.addEventListener("click", () => onDayTap(day));
    grid.appendChild(cell);
  }

  document.getElementById("summary").textContent =
    `Diesen Monat: ${counts.frueh}× Früh · ${counts.spaet}× Spät · ${counts.nacht}× Nacht · ${counts.urlaub} Tage Urlaub` +
    (counts.fb ? ` · ${counts.fb}× FB` : "");
  renderStamps();
}

// Jedes zweite Wochenende (Sa + So) ab dem Samstag aus den Einstellungen
function isServiceWeekend(day) {
  if (!WEEKEND.on || !WEEKEND.anchor) return false;
  const dow = parse(day).getUTCDay();
  if (dow !== 6 && dow !== 0) return false;
  const sat = dow === 6 ? day : addDays(day, -1);
  const diff = Math.round((parse(sat) - parse(WEEKEND.anchor)) / 86400000);
  return ((diff % 14) + 14) % 14 === 0;
}

function renderStamps() {
  const box = document.getElementById("stamps");
  box.innerHTML = "";
  const opts = [...[...WORK_SHIFTS, "fb"].map((k) => ({ key: k, label: SHIFTS[k].label, cls: SHIFTS[k].cls })), { key: "frei", label: "Frei", cls: "frei" }];
  for (const o of opts) {
    const b = document.createElement("button");
    b.className = "stamp " + o.cls + (state.stamp === o.key ? " active" : "");
    b.textContent = o.label;
    b.addEventListener("click", () => {
      state.stamp = state.stamp === o.key ? null : o.key;
      document.getElementById("stampHint").textContent = state.stamp
        ? (state.stamp === "frei" ? "Tage antippen, um die Schicht zu löschen" : `Tage antippen für ${o.label}`)
        : "Schicht wählen, dann Tage antippen";
      renderStamps();
    });
    box.appendChild(b);
  }
}

function onDayTap(day) {
  if (state.busy) return;
  if (state.stamp === "frei") clearDay(day);
  else if (state.stamp) setShift(day, state.stamp);
  else openSheet(day);
}

function openSheet(day) {
  state.sheetDay = day;
  document.getElementById("sheetTitle").textContent = prettyDate(day);
  const ex = document.getElementById("sheetExisting");
  ex.innerHTML = "";
  const seen = new Set();
  for (const { ev, key } of state.byDay[day] || []) {
    if (seen.has(ev.id)) continue;
    seen.add(ev.id);
    const row = document.createElement("div");
    row.className = "existing " + SHIFTS[key].cls;
    const s = SHIFTS[key];
    const when = s.allDay
      ? (ev.end.date === addDays(ev.start.date, 1) ? "ganztägig" : `${shortDate(ev.start.date)} bis ${shortDate(addDays(ev.end.date, -1))}`)
      : `${s.start} – ${s.end} Uhr`;
    row.innerHTML = `<span><b>${s.title}</b><br><small>${when}</small></span>`;
    const del = document.createElement("button");
    del.className = "danger";
    del.textContent = "Löschen";
    del.addEventListener("click", async () => { closeSheet(); await removeEvents([ev], `${s.label} gelöscht`); });
    row.appendChild(del);
    ex.appendChild(row);
  }

  const btns = document.getElementById("sheetButtons");
  btns.innerHTML = "";
  for (const key of [...WORK_SHIFTS, "urlaub", "fb"]) {
    const s = SHIFTS[key];
    const b = document.createElement("button");
    b.className = "choice " + s.cls;
    b.innerHTML = `<b>${s.label}</b><small>${s.allDay ? "ganztägig" : `${s.start} – ${s.end}`}</small>`;
    b.addEventListener("click", () => {
      if (s.allDay) {
        state.rangeKey = key;
        document.getElementById("vacationBox").hidden = false;
        document.getElementById("vacationLabel").textContent = `${s.label === "FB" ? "Fortbildung" : s.label} bis einschließlich`;
        document.getElementById("vacationSave").textContent = `${s.label === "FB" ? "Fortbildung" : s.label} eintragen`;
        const inp = document.getElementById("vacationEnd");
        inp.min = day; inp.value = day;
      } else { closeSheet(); setShift(day, key); }
    });
    btns.appendChild(b);
  }
  document.getElementById("vacationBox").hidden = true;
  document.getElementById("sheet").hidden = false;
  document.getElementById("sheetBackdrop").hidden = false;
}

function closeSheet() {
  document.getElementById("sheet").hidden = true;
  document.getElementById("sheetBackdrop").hidden = true;
}

function setBusy(b) { state.busy = b; document.body.classList.toggle("busy", b); }

let toastTimer;
function toast(msg) {
  const t = document.getElementById("toast");
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 2500);
}
function banner(msg) {
  const b = document.getElementById("banner");
  b.hidden = !msg; b.textContent = msg || "";
}

function changeMonth(delta) {
  state.month += delta;
  if (state.month < 0) { state.month = 11; state.year--; }
  if (state.month > 11) { state.month = 0; state.year++; }
  render();
  loadMonth();
}

// ---------- Einstellungen ----------
function openSettings() {
  document.getElementById("setName").value = PLAN_NAME;
  document.getElementById("setWeekendOn").checked = WEEKEND.on;
  document.getElementById("setWeekendAnchor").value = WEEKEND.anchor;
  const box = document.getElementById("settingsShifts");
  box.innerHTML = "";
  for (const [key, s] of Object.entries(SHIFTS)) {
    const card = document.createElement("div");
    card.className = "set-shift " + s.cls;
    card.dataset.key = key;
    card.innerHTML = `<h3>${s.label}</h3>
      <label class="wide">Titel im Kalender<input type="text" data-f="title"></label>
      <label class="wide">Kürzel auf dem Papier-Dienstplan (für Foto-Import)<input type="text" data-f="codes" placeholder="z. B. F, FD"></label>` +
      `<label class="set-color wide">Farbe <input type="color" data-f="color"></label>` +
      (s.allDay ? "" : `<label>Beginn<input type="time" data-f="start"></label>
      <label>Ende<input type="time" data-f="end"></label>
      <span class="note"></span>`);
    card.querySelector('[data-f="title"]').value = s.title;
    card.querySelector('[data-f="codes"]').value = s.codes;
    card.querySelector('[data-f="color"]').value = s.color;
    if (!s.allDay) {
      card.querySelector('[data-f="start"]').value = s.start;
      card.querySelector('[data-f="end"]').value = s.end;
      const note = card.querySelector(".note");
      const upd = () => {
        const a = card.querySelector('[data-f="start"]').value, b = card.querySelector('[data-f="end"]').value;
        note.textContent = a && b && b <= a ? "Endet am nächsten Tag" : "";
      };
      card.querySelectorAll("input[type=time]").forEach((i) => i.addEventListener("input", upd));
      upd();
    }
    box.appendChild(card);
  }
  document.getElementById("settings").hidden = false;
}

function saveSettings() {
  let old = {};
  try { old = JSON.parse(localStorage.getItem("dp_settings") || "{}").shifts || {}; } catch (_) {}
  const out = {};
  for (const card of document.querySelectorAll("#settingsShifts .set-shift")) {
    const key = card.dataset.key;
    const title = card.querySelector('[data-f="title"]').value.trim() || DEFAULT_SHIFTS[key].title;
    const codes = card.querySelector('[data-f="codes"]').value.trim() || DEFAULT_SHIFTS[key].codes;
    const color = card.querySelector('[data-f="color"]').value || DEFAULT_SHIFTS[key].color;
    const entry = { title, codes, color, oldTitles: [...new Set([...(SHIFTS[key].knownTitles || [])].filter((t) => t !== title))] };
    if (!DEFAULT_SHIFTS[key].allDay) {
      const start = card.querySelector('[data-f="start"]').value, end = card.querySelector('[data-f="end"]').value;
      if (!start || !end || start === end) { toast(`Bitte Beginn und Ende bei ${DEFAULT_SHIFTS[key].label} prüfen`); return; }
      entry.start = start; entry.end = end;
    }
    out[key] = { ...(old[key] || {}), ...entry };
  }
  const name = document.getElementById("setName").value.trim() || "Sandra";
  let anchor = document.getElementById("setWeekendAnchor").value || DEFAULT_WEEKEND.anchor;
  const dow = parse(anchor).getUTCDay();
  if (dow !== 6) anchor = addDays(anchor, dow === 0 ? -1 : 6 - dow);   // auf den Samstag legen
  const weekend = { on: document.getElementById("setWeekendOn").checked, anchor };
  localStorage.setItem("dp_settings", JSON.stringify({ shifts: out, name, weekend }));
  loadSettings();
  document.getElementById("settings").hidden = true;
  indexEvents(); render();
  toast("Einstellungen gespeichert");
}

function resetSettings() {
  document.getElementById("setName").value = "Sandra";
  document.getElementById("setWeekendOn").checked = DEFAULT_WEEKEND.on;
  document.getElementById("setWeekendAnchor").value = DEFAULT_WEEKEND.anchor;
  for (const card of document.querySelectorAll("#settingsShifts .set-shift")) {
    const def = DEFAULT_SHIFTS[card.dataset.key];
    card.querySelector('[data-f="title"]').value = def.title;
    card.querySelector('[data-f="codes"]').value = def.codes;
    card.querySelector('[data-f="color"]').value = def.color;
    if (!def.allDay) {
      card.querySelector('[data-f="start"]').value = def.start;
      card.querySelector('[data-f="end"]').value = def.end;
      card.querySelector('[data-f="end"]').dispatchEvent(new Event("input"));
    }
  }
}

// ---------- Demo-Modus (ohne Google, speichert nur im Browser) ----------
function demoApi(method, path, body) {
  const all = JSON.parse(localStorage.getItem("dp_demo") || "[]");
  const save = () => localStorage.setItem("dp_demo", JSON.stringify(all));
  if (method === "GET") return Promise.resolve({ items: all.map(demoNormalize) });
  if (method === "POST") {
    const ev = { ...body, id: "demo" + Date.now() + Math.random().toString(36).slice(2, 6), status: "confirmed" };
    all.push(ev); save();
    return Promise.resolve(demoNormalize(ev));
  }
  if (method === "DELETE") {
    const id = decodeURIComponent(path.split("/").pop());
    const i = all.findIndex((e) => e.id === id);
    if (i >= 0) all.splice(i, 1);
    save();
    return Promise.resolve(null);
  }
}
function demoNormalize(ev) {
  if (ev.start.date) return ev;
  return { ...ev, start: { ...ev.start, dateTime: ev.start.dateTime + "+01:00" }, end: { ...ev.end, dateTime: ev.end.dateTime + "+01:00" } };
}

// ---------- Start ----------
function init() {
  const t = todayStr();
  state.year = +t.slice(0, 4);
  state.month = +t.slice(5, 7) - 1;
  document.getElementById("prev").addEventListener("click", () => changeMonth(-1));
  document.getElementById("next").addEventListener("click", () => changeMonth(1));
  document.getElementById("monthLabel").addEventListener("click", () => {
    const n = todayStr(); state.year = +n.slice(0, 4); state.month = +n.slice(5, 7) - 1; render(); loadMonth();
  });
  document.getElementById("loginBtn").addEventListener("click", connect);
  document.getElementById("settingsBtn").addEventListener("click", openSettings);
  document.getElementById("settingsSave").addEventListener("click", saveSettings);
  document.getElementById("settingsClose").addEventListener("click", () => (document.getElementById("settings").hidden = true));
  document.getElementById("settingsReset").addEventListener("click", resetSettings);
  document.getElementById("sheetClose").addEventListener("click", closeSheet);
  document.getElementById("sheetBackdrop").addEventListener("click", closeSheet);
  document.getElementById("vacationSave").addEventListener("click", () => {
    const from = state.sheetDay, to = document.getElementById("vacationEnd").value || from;
    closeSheet(); addAllDay(state.rangeKey || "urlaub", from, to);
  });

  if (DEMO) banner(DEMO_MSG);
  readRedirectToken();
  render();
  if (DEMO || savedToken()) loadMonth();
  else if (!trySilentLogin()) { showLogin(true); loadMonth(); }   // zeigt den gespeicherten Stand

  if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js");
}

init();
