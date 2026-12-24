"use strict";
// Mein Dienstplan: allgemeine Version. Alle Daten liegen nur auf dem Gerät (localStorage).

const STORE = "mein_dienstplan_app";
const MONTHS = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
const WEEKDAYS_LONG = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];

const PRESET = {
  frueh:  { name: "Frühdienst",  label: "Früh",   start: "06:00", end: "14:00", color: "#4ad3db", codes: "F, FD, Früh, Frühdienst" },
  spaet:  { name: "Spätdienst",  label: "Spät",   start: "14:00", end: "22:00", color: "#f18dbf", codes: "S, SD, Spät, Spätdienst" },
  nacht:  { name: "Nachtdienst", label: "Nacht",  start: "22:00", end: "06:00", color: "#00ae57", codes: "N, ND, Nacht, Nachtdienst" },
  urlaub: { name: "Urlaub",      label: "Urlaub", allDay: true, color: "#f5c400", codes: "U, UL, Urlaub" },
  fb:     { name: "Fortbildung", label: "FB",     allDay: true, color: "#0e8f99", codes: "FB, Fortbildung" },
};
const TEMPLATES = [
  { title: "Drei Schichten", text: "Früh, Spät, Nacht, Urlaub, Fortbildung", keys: ["frueh", "spaet", "nacht", "urlaub", "fb"] },
  { title: "Zwei Schichten", text: "Früh, Spät, Urlaub, Fortbildung", keys: ["frueh", "spaet", "urlaub", "fb"] },
  { title: "Selbst anlegen", text: "Nur Urlaub, den Rest legst du an", keys: ["urlaub"] },
];
const NEW_COLORS = ["#6c8cff", "#ff9f43", "#a66bd6", "#e05a5a", "#8fbf3f", "#8d6e63"];

// ---------- Datum-Hilfen ("JJJJ-MM-TT", gerechnet in UTC, damit die Sommerzeit nicht stört) ----------
const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const parse = (s) => new Date(s + "T00:00:00Z");
const addDays = (s, n) => { const d = parse(s); d.setUTCDate(d.getUTCDate() + n); return ymd(d); };
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const prettyDate = (s) => { const d = parse(s); return `${WEEKDAYS_LONG[d.getUTCDay()]}, ${d.getUTCDate()}. ${MONTHS[d.getUTCMonth()]}`; };
const shortDate = (s) => { const d = parse(s); return `${d.getUTCDate()}.${d.getUTCMonth() + 1}.`; };
const isDay = (s) => typeof s === "string" && /^\d{4}-\d\d-\d\d$/.test(s) && !isNaN(parse(s)) && ymd(parse(s)) === s;
const isTime = (s) => typeof s === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

const $ = (id) => document.getElementById(id);
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

// ---------- Daten ----------
// data.days: "JJJJ-MM-TT" -> Liste von Schicht-IDs
let data = emptyData();
let SHIFTS = {};              // ID -> Schicht (aus data.shifts)
const state = { year: 0, month: 0, stamp: null, sheetDay: null, rangeId: null, editId: null };

function emptyData() { return { version: 1, ready: false, name: "", weekend: { on: false, anchor: "" }, shifts: [], days: {} }; }
const newId = () => "s" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

// Gespeicherte Daten oder eine Sicherungsdatei prüfen. Ungültiges wird weggelassen.
function clean(raw) {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.shifts)) return null;
  const out = emptyData();
  out.ready = true;
  out.name = String(raw.name || "").slice(0, 60);
  const ids = new Set();
  for (const s of raw.shifts) {
    if (!s || typeof s.id !== "string" || !/^s[a-z0-9]+$/.test(s.id) || ids.has(s.id)) continue;
    const allDay = !!s.allDay;
    if (!allDay && !(isTime(s.start) && isTime(s.end))) continue;
    const name = String(s.name || "Schicht").slice(0, 40);
    ids.add(s.id);
    out.shifts.push({
      id: s.id, name, label: String(s.label || name).slice(0, 7), allDay,
      ...(allDay ? {} : { start: s.start, end: s.end }),
      color: /^#[0-9a-f]{6}$/i.test(s.color) ? s.color : "#6c8cff",
      codes: String(s.codes || "").slice(0, 80),
    });
  }
  for (const [day, list] of Object.entries(raw.days || {})) {
    if (!isDay(day) || !Array.isArray(list)) continue;
    const ok = [...new Set(list)].filter((id) => ids.has(id));
    if (ok.length) out.days[day] = ok;
  }
  if (raw.weekend && isDay(raw.weekend.anchor)) out.weekend = { on: !!raw.weekend.on, anchor: raw.weekend.anchor };
  return out;
}

function load() {
  const text = localStorage.getItem(STORE);
  if (!text) return;
  let parsed = null;
  try { parsed = clean(JSON.parse(text)); } catch (_) {}
  if (parsed) data = parsed;
  else localStorage.setItem(STORE + "_defekt", text);   // nicht lesbar: aufheben statt überschreiben
}

function save() {
  SHIFTS = Object.fromEntries(data.shifts.map((s) => [s.id, s]));
  try { localStorage.setItem(STORE, JSON.stringify(data)); return true; }
  catch (_) { toast("Speichern hat nicht geklappt. Ist der Speicher voll?"); return false; }
}

// Einträge ändern, speichern, neu zeichnen und Rückgängig anbieten
function changeDays(msg, fn) {
  const before = JSON.stringify(data.days);
  fn(data.days);
  if (JSON.stringify(data.days) === before) return;
  const ok = save();
  render();
  if (ok) toast(msg, () => { data.days = JSON.parse(before); if (save()) toast("Rückgängig gemacht"); render(); });
}
function putDay(days, day, ids) { if (ids.length) days[day] = ids; else delete days[day]; }

// ---------- Farben ----------
function mix(hex, other, t) {
  return "#" + hex.match(/[0-9a-f]{2}/gi).map((x) => Math.round(parseInt(x, 16) * (1 - t) + other * t).toString(16).padStart(2, "0")).join("");
}
// --c kräftig, --c-bg hell, --c-ink dunkle Schrift auf hell, --c-on lesbare Schrift auf kräftig
function paint(node, s) {
  const [r, g, b] = s.color.match(/[0-9a-f]{2}/gi).map((x) => { const v = parseInt(x, 16) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  node.style.setProperty("--c", s.color);
  node.style.setProperty("--c-bg", mix(s.color, 255, 0.75));
  node.style.setProperty("--c-ink", mix(s.color, 0, 0.6));
  node.style.setProperty("--c-on", lum > 0.18 ? "#14181f" : "#ffffff");
  return node;
}
const timeText = (s) => (s.allDay ? "ganztägig" : `${s.start} – ${s.end}`);

// ---------- Monatsansicht ----------
function render() {
  $("monthLabel").textContent = `${MONTHS[state.month]} ${state.year}`;
  const first = `${state.year}-${pad(state.month + 1)}-01`;
  const gridStart = addDays(first, -((parse(first).getUTCDay() + 6) % 7));
  const today = todayStr();
  const grid = $("grid");
  grid.innerHTML = "";
  const counts = {};
  for (let i = 0; i < 42; i++) {
    const day = addDays(gridStart, i);
    const d = parse(day);
    const inMonth = d.getUTCMonth() === state.month;
    if (i >= 28 && i % 7 === 0 && !inMonth) break;      // keine leere letzte Zeile
    const cell = el("button", "day" + (inMonth ? "" : " other") + (day === today ? " today" : "") + (d.getUTCDay() % 6 === 0 ? " weekend" : ""));
    cell.dataset.day = day;
    cell.appendChild(el("span", "num", d.getUTCDate()));
    const ids = data.days[day] || [];
    for (const id of ids) {
      cell.appendChild(paint(el("span", "tag", SHIFTS[id].label), SHIFTS[id]));
      if (inMonth) counts[id] = (counts[id] || 0) + 1;
    }
    if (ids.length) paint(cell, SHIFTS[ids[0]]).classList.add("filled");
    else if (isServiceWeekend(day)) { cell.appendChild(el("span", "tag wedienst", "Dienst")); cell.classList.add("has-wedienst"); }
    cell.setAttribute("aria-label", [prettyDate(day), ...ids.map((id) => SHIFTS[id].name)].join(", "));
    cell.addEventListener("click", () => onDayTap(day));
    grid.appendChild(cell);
  }
  const parts = data.shifts.filter((s) => counts[s.id]).map((s) => `${counts[s.id]}× ${s.label}`);
  $("summary").textContent = parts.length ? "Diesen Monat: " + parts.join(" · ") : "Diesen Monat ist noch nichts eingetragen";
  renderStamps();
}

// Jedes zweite Wochenende (Sa + So) ab dem Samstag aus den Einstellungen
function isServiceWeekend(day) {
  if (!data.weekend.on || !data.weekend.anchor) return false;
  const dow = parse(day).getUTCDay();
  if (dow !== 6 && dow !== 0) return false;
  const diff = Math.round((parse(dow === 6 ? day : addDays(day, -1)) - parse(data.weekend.anchor)) / 86400000);
  return diff % 14 === 0;
}

function renderStamps() {
  if (state.stamp && state.stamp !== "frei" && !SHIFTS[state.stamp]) state.stamp = null;
  $("stampHint").textContent = !state.stamp ? "Schicht wählen, dann Tage antippen"
    : state.stamp === "frei" ? "Tage antippen, um sie zu leeren" : `Tage antippen für ${SHIFTS[state.stamp].name}`;
  const box = $("stamps");
  box.innerHTML = "";
  for (const s of [...data.shifts, { id: "frei", label: "Frei", color: "#bbbbbb" }]) {
    const b = paint(el("button", "stamp" + (state.stamp === s.id ? " active" : ""), s.label), s);
    b.setAttribute("aria-pressed", state.stamp === s.id);
    b.addEventListener("click", () => { state.stamp = state.stamp === s.id ? null : s.id; renderStamps(); });
    box.appendChild(b);
  }
}

function onDayTap(day) {
  const id = state.stamp;
  if (!id) openSheet(day);
  else if (id === "frei") changeDays(`${shortDate(day)} geleert`, (days) => { delete days[day]; });
  else changeDays(`${SHIFTS[id].label} am ${shortDate(day)} eingetragen`, (days) => { days[day] = [id]; });
}

function changeMonth(delta) {
  const m = state.year * 12 + state.month + delta;
  state.year = Math.floor(m / 12); state.month = m % 12;
  render();
}
function goToday() { const t = todayStr(); state.year = +t.slice(0, 4); state.month = +t.slice(5, 7) - 1; render(); }

// ---------- Ein Tag ----------
function openSheet(day) {
  state.sheetDay = day;
  $("sheetTitle").textContent = prettyDate(day);
  const ids = data.days[day] || [];
  const ex = $("sheetExisting");
  ex.innerHTML = "";
  for (const id of ids) {
    const s = SHIFTS[id];
    const row = paint(el("div", "existing"), s);
    const text = el("span");
    text.append(el("b", "", s.name), el("br"), el("small", "", timeText(s)));
    const del = el("button", "danger", "Löschen");
    del.addEventListener("click", () => {
      closeSheet();
      changeDays(`${s.label} am ${shortDate(day)} gelöscht`, (days) => putDay(days, day, ids.filter((x) => x !== id)));
    });
    row.append(text, del);
    ex.appendChild(row);
  }
  const btns = $("sheetButtons");
  btns.innerHTML = "";
  for (const s of data.shifts) {
    if (ids.includes(s.id) && !s.allDay) continue;
    const b = paint(el("button", "choice"), s);
    b.append(el("b", "", s.label), el("small", "", timeText(s)));
    b.addEventListener("click", () => {
      if (!s.allDay) { closeSheet(); addShift(s.id, day, day); return; }
      state.rangeId = s.id;
      $("rangeLabel").textContent = `${s.name} bis einschließlich`;
      $("rangeEnd").min = day; $("rangeEnd").value = day;
      $("rangeBox").hidden = false;
      $("rangeBox").scrollIntoView({ block: "nearest" });
    });
    btns.appendChild(b);
  }
  $("rangeBox").hidden = true;
  $("sheet").hidden = $("sheetBackdrop").hidden = false;
}
function closeSheet() { $("sheet").hidden = $("sheetBackdrop").hidden = true; }

// Schicht zu den Tagen dazuschreiben. Vorhandene Einträge bleiben stehen.
function addShift(id, from, to) {
  const s = SHIFTS[id];
  if (!isDay(to) || to < from) { toast("Das Ende liegt vor dem Anfang"); return; }
  if (to > addDays(from, 366)) { toast("Bitte höchstens ein Jahr auf einmal"); return; }
  const when = from === to ? `am ${shortDate(from)}` : `${shortDate(from)} bis ${shortDate(to)}`;
  changeDays(`${s.label} ${when} eingetragen`, (days) => {
    for (let d = from; d <= to; d = addDays(d, 1)) days[d] = [...new Set([...(days[d] || []), id])];
  });
}

// ---------- Einstellungen ----------
function openSettings() {
  $("setName").value = data.name;
  $("setWeekendOn").checked = data.weekend.on;
  $("setWeekendAnchor").value = data.weekend.anchor;
  $("weekendAnchorRow").hidden = !data.weekend.on;
  renderShiftList();
  $("settings").hidden = false;
}

function renderShiftList() {
  const box = $("shiftList");
  box.innerHTML = "";
  for (const s of data.shifts) {
    const b = paint(el("button", "shift-row"), s);
    const text = el("span", "grow");
    text.append(el("b", "", s.name), el("small", "", timeText(s)));
    b.append(el("span", "tag", s.label), text, el("span", "chev", "›"));
    b.addEventListener("click", () => openEditor(s.id));
    box.appendChild(b);
  }
}

function saveWeekend() {
  const on = $("setWeekendOn").checked;
  let anchor = $("setWeekendAnchor").value;
  if (!isDay(anchor)) anchor = todayStr();
  const dow = parse(anchor).getUTCDay();
  if (dow !== 6) anchor = addDays(anchor, dow === 0 ? -1 : 6 - dow);   // auf den Samstag legen
  data.weekend = { on, anchor };
  $("setWeekendAnchor").value = anchor;
  $("weekendAnchorRow").hidden = !on;
  save(); render();
}

function openEditor(id) {
  state.editId = id;
  const s = id ? SHIFTS[id] : { name: "", label: "", start: "08:00", end: "16:00", color: NEW_COLORS[data.shifts.length % NEW_COLORS.length], codes: "" };
  $("editorTitle").textContent = id ? "Schicht ändern" : "Neue Schicht";
  $("edName").value = s.name;
  $("edLabel").value = s.label;
  $("edAllDay").checked = !!s.allDay;
  $("edStart").value = s.start || "08:00";
  $("edEnd").value = s.end || "16:00";
  $("edColor").value = s.color;
  $("edCodes").value = s.codes;
  $("edDelete").hidden = $("edMove").hidden = !id;
  updateMove();
  updateEditor();
  $("editor").hidden = false;
  $("editor").scrollTop = 0;
}
function updateMove() {
  const i = data.shifts.findIndex((s) => s.id === state.editId);
  $("edUp").disabled = i <= 0;
  $("edDown").disabled = i === data.shifts.length - 1;
}
function updateEditor() {
  $("edTimes").hidden = $("edAllDay").checked;
  const a = $("edStart").value, b = $("edEnd").value;
  $("edNote").textContent = a && b && b <= a ? "Endet am nächsten Tag" : "";
}
function moveShift(delta) {
  const i = data.shifts.findIndex((s) => s.id === state.editId), j = i + delta;
  if (i < 0 || j < 0 || j >= data.shifts.length) return;
  [data.shifts[i], data.shifts[j]] = [data.shifts[j], data.shifts[i]];
  if (save()) toast(`Jetzt an Stelle ${j + 1}`);
  updateMove(); renderShiftList(); render();
}
function saveEditor() {
  const name = $("edName").value.trim();
  if (!name) { toast("Bitte einen Namen eintragen"); $("edName").focus(); return; }
  const allDay = $("edAllDay").checked;
  const start = $("edStart").value, end = $("edEnd").value;
  if (!allDay && !(isTime(start) && isTime(end))) { toast("Bitte Beginn und Ende eintragen"); return; }
  const s = {
    id: state.editId || newId(), name, label: $("edLabel").value.trim() || name.slice(0, 7), allDay,
    ...(allDay ? {} : { start, end }), color: $("edColor").value, codes: $("edCodes").value.trim(),
  };
  if (state.editId) data.shifts = data.shifts.map((x) => (x.id === s.id ? s : x));
  else data.shifts.push(s);
  if (save()) toast(`${name} gespeichert`);
  $("editor").hidden = true;
  renderShiftList(); render();
}
async function deleteShift() {
  const s = SHIFTS[state.editId];
  const used = Object.values(data.days).filter((ids) => ids.includes(s.id)).length;
  const extra = used ? ` Sie ist an ${used} ${used === 1 ? "Tag" : "Tagen"} eingetragen und verschwindet auch dort.` : "";
  if (!(await ask(`„${s.name}“ löschen?${extra}`, "Löschen"))) return;
  data.shifts = data.shifts.filter((x) => x.id !== s.id);
  for (const [day, ids] of Object.entries(data.days)) putDay(data.days, day, ids.filter((x) => x !== s.id));
  if (save()) toast(`${s.name} gelöscht`);
  $("editor").hidden = true;
  renderShiftList(); render();
}

// ---------- Sicherung ----------
function backupSave() {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: "application/json" }));
  const a = el("a");
  a.href = url; a.download = `dienstplan-sicherung-${todayStr()}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  toast("Sicherungsdatei liegt bei den Downloads");
}
async function backupLoad(file) {
  if (!file) return;
  let next = null;
  try { next = clean(JSON.parse(await file.text())); } catch (_) {}
  if (!next) { toast("Das ist keine Sicherungsdatei dieser App"); return; }
  const n = Object.keys(next.days).length;
  if (data.ready && !(await ask(`Sicherung mit ${n} eingetragenen Tagen laden? Der jetzige Dienstplan auf diesem Handy wird dabei ersetzt.`, "Ersetzen"))) return;
  data = next;
  const ok = save();
  $("welcome").hidden = $("settings").hidden = true;
  render();
  if (ok) toast(`Sicherung geladen: ${n} Tage`);
}

// ---------- Rückfrage und Hinweise ----------
function ask(text, yes) {
  $("askText").textContent = text;
  $("askYes").textContent = yes;
  $("ask").hidden = false;
  return new Promise((resolve) => {
    const done = (v) => { $("ask").hidden = true; resolve(v); };
    $("askYes").onclick = () => done(true);
    $("askNo").onclick = () => done(false);
  });
}
let toastTimer;
function toast(msg, undo) {
  $("toastText").textContent = msg;
  $("toastUndo").hidden = !undo;
  $("toastUndo").onclick = undo || null;
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("toast").hidden = true), undo ? 5000 : 2500);
}

// ---------- Erster Start ----------
function showWelcome() {
  for (const t of TEMPLATES) {
    const b = el("button", "welcome-choice");
    b.append(el("b", "", t.title), el("small", "", t.text));
    b.addEventListener("click", () => {
      data = { ...emptyData(), ready: true, shifts: t.keys.map((k) => ({ id: newId(), allDay: false, ...PRESET[k] })) };
      save(); render();
      $("welcome").hidden = true;
      openSettings();
      toast("Passe jetzt deine Zeiten an");
    });
    $("welcomeChoices").appendChild(b);
  }
  $("welcome").hidden = false;
}

function init() {
  load();
  if (data.ready) save();
  goToday();
  if (!data.ready) showWelcome();
  $("prev").addEventListener("click", () => changeMonth(-1));
  $("next").addEventListener("click", () => changeMonth(1));
  $("monthLabel").addEventListener("click", goToday);
  $("sheetClose").addEventListener("click", closeSheet);
  $("sheetBackdrop").addEventListener("click", closeSheet);
  $("rangeSave").addEventListener("click", () => { closeSheet(); addShift(state.rangeId, state.sheetDay, $("rangeEnd").value || state.sheetDay); });
  $("settingsBtn").addEventListener("click", openSettings);
  $("settingsClose").addEventListener("click", () => ($("settings").hidden = true));
  $("setName").addEventListener("change", () => { data.name = $("setName").value.trim(); save(); });
  $("setWeekendOn").addEventListener("change", saveWeekend);
  $("setWeekendAnchor").addEventListener("change", saveWeekend);
  $("shiftAdd").addEventListener("click", () => openEditor(null));
  $("edCancel").addEventListener("click", () => ($("editor").hidden = true));
  $("edSave").addEventListener("click", saveEditor);
  $("edDelete").addEventListener("click", deleteShift);
  $("edUp").addEventListener("click", () => moveShift(-1));
  $("edDown").addEventListener("click", () => moveShift(1));
  for (const id of ["edAllDay", "edStart", "edEnd"]) $(id).addEventListener("input", updateEditor);
  $("backupSave").addEventListener("click", backupSave);
  for (const id of ["backupLoad", "welcomeRestore"]) $(id).addEventListener("click", () => $("backupInput").click());
  $("backupInput").addEventListener("change", (e) => { const f = e.target.files[0]; e.target.value = ""; backupLoad(f); });

  // Browser bitten, die Daten bei knappem Speicher nicht automatisch zu löschen
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
}
init();
