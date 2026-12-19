"use strict";
// Foto-Import: Texterkennung (Tesseract) läuft komplett im Handy, nichts wird hochgeladen.
// Ablauf: Monat wählen → Foto → Text erkennen → Liste prüfen → eintragen.

const IMP = { worker: null, year: 0, month: 0, result: null, imgUrl: null };
const FREE_CODES = ["-", "–", "—", "x", "frei", "ruhe"];

const normTok = (t) => t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9\-–—\/]/g, "");

function codeTable() {
  const table = {};
  for (const [key, s] of Object.entries(SHIFTS)) {
    for (const c of String(s.codes || "").split(/[,;]/)) {
      const n = normTok(c.trim());
      if (n) table[n] = key;
    }
  }
  for (const f of FREE_CODES) if (!(f in table)) table[f] = "frei";
  return table;
}

// ---------- Text auswerten ----------
// Ein erkanntes Wort in Kürzel zerlegen. Tabellenlinien werden oft als | I l 1 / erkannt
// und kleben an den Buchstaben (z. B. "FIS" = F | S), deshalb wird hier aufgeräumt.
function wordCodes(raw, codes) {
  const out = [];
  const parts = raw.split(/[|!\[\](){}]+/);
  let offset = 0;
  for (const part of parts) {
    const start = raw.indexOf(part, offset);
    offset = start + part.length;
    if (!part) continue;
    const frac = (i, len) => (start + i + len / 2) / raw.length;
    let n = normTok(part.replace(/\$/g, "S"));
    if (/^([a-z])\1+$/.test(n) && n[0] in codes) n = n[0]; // "Ss" → "s" (Buchstabe doppelt erkannt)
    if (n in codes) { out.push({ key: codes[n], frac: frac(0, part.length) }); continue; }
    const stripped = part.replace(/^[Il1\/]+|[Il1\/]+$/g, "");
    const lead = part.indexOf(stripped);
    const ns = normTok(stripped);
    if (ns && ns in codes) { out.push({ key: codes[ns], frac: frac(lead, stripped.length) }); continue; }
    // mehrere Einzel-Kürzel, getrennt durch Linien-Reste: "NININ", "F/S"
    if (/^[A-Za-zÄÖÜäöü-](?:[Il1\/]+[A-Za-zÄÖÜäöü-])+$/.test(stripped)) {
      let i = 0;
      for (const ch of stripped) {
        const c = normTok(ch);
        if (!/[Il1\/]/.test(ch) && c in codes) out.push({ key: codes[c], frac: frac(lead + i, 1) });
        i++;
      }
    }
  }
  return out;
}

function parseRoster(data, year, month) {
  const codes = codeTable();
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const dayStr = (d) => `${year}-${pad(month + 1)}-${pad(d)}`;
  const found = {};          // "JJJJ-MM-TT" -> key ("frueh" … oder "frei")

  // Zeilen mit Wörtern und Positionen (x-Mitte) aus der Texterkennung
  const lines = (data.lines || []).map((ln) => {
    const items = [];
    for (const w of ln.words || []) {
      const t = (w.text || "").trim();
      if (!t) continue;
      const x0 = w.bbox.x0, x1 = w.bbox.x1;
      const dm = t.match(/^(\d{1,2})\.(\d{1,2})\.?(\d{2,4})?$/);
      if (dm) {
        const d = +dm[1], mo = +dm[2] - 1;
        items.push(mo === month && d >= 1 && d <= daysInMonth ? { type: "date", day: d, x: (x0 + x1) / 2 } : { type: "otherdate" });
        continue;
      }
      const num = t.replace(/[|!\[\]]/g, "");
      if (/^\d{1,2}$/.test(num) && +num >= 1 && +num <= 31) { items.push({ type: "num", day: +num, x: (x0 + x1) / 2 }); continue; }
      for (const c of wordCodes(t, codes)) items.push({ type: "code", key: c.key, x: x0 + c.frac * (x1 - x0) });
    }
    return items;
  });

  // 1) Liste untereinander: Datum, dahinter das Kürzel
  for (const items of lines) {
    for (let i = 0; i < items.length; i++) {
      if (items[i].type !== "date") continue;
      for (let j = i + 1; j < items.length && items[j].type !== "date" && items[j].type !== "otherdate"; j++) {
        if (items[j].type === "code") { found[dayStr(items[i].day)] ??= items[j].key; break; }
      }
    }
  }

  // 2) Tabelle quer: Kopfzeile mit Tagen 1 2 3 …, darunter die Kürzel.
  //    Die Spalte wird über die Position im Bild bestimmt, nicht über die Reihenfolge.
  if (Object.keys(found).length < 3) {
    for (let i = 0; i < lines.length - 1; i++) {
      const head = lines[i].filter((x) => x.type === "num" || x.type === "date");
      const fit = fitColumns(head);
      if (!fit) continue;
      for (let k = i + 1; k < Math.min(i + 4, lines.length); k++) {
        const row = lines[k].filter((x) => x.type === "code");
        if (row.length < 3) continue;
        for (const c of row) {
          const d = Math.round((c.x - fit.a) / fit.b);
          if (d >= 1 && d <= daysInMonth) found[dayStr(d)] ??= c.key;
        }
        break;
      }
      if (Object.keys(found).length >= 3) break;
    }
  }

  // 3) Notlösung: alle Kürzel der Reihe nach ab dem 1. des Monats
  let mode = "datiert";
  if (Object.keys(found).length < 3) {
    const seq = lines.flat().filter((x) => x.type === "code");
    if (seq.length >= 7) {
      mode = "reihenfolge";
      seq.slice(0, daysInMonth).forEach((c, idx) => { found[dayStr(idx + 1)] = c.key; });
    } else mode = "nichts";
  }
  return { found, mode };
}

// Aus den erkannten Tageszahlen der Kopfzeile die Spalten berechnen: x = a + b * Tag
function fitColumns(head) {
  if (head.length < 5) return null;
  const slopes = [];
  for (let i = 0; i < head.length; i++)
    for (let j = i + 1; j < head.length; j++)
      if (head[j].day !== head[i].day) slopes.push((head[j].x - head[i].x) / (head[j].day - head[i].day));
  const med = (arr) => { const s = [...arr].sort((p, q) => p - q); return s[Math.floor(s.length / 2)]; };
  const b = med(slopes);
  if (!(b > 0)) return null;
  const a = med(head.map((h) => h.x - b * h.day));
  const good = head.filter((h) => Math.abs(h.x - (a + b * h.day)) < b * 0.4).length;
  return good >= Math.max(5, head.length * 0.5) ? { a, b } : null;
}

// ---------- Texterkennung ----------
function loadScript(src) {
  return new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = src; s.onload = res; s.onerror = () => rej(new Error("Skript nicht geladen"));
    document.head.appendChild(s);
  });
}

async function getWorker() {
  if (IMP.worker) return IMP.worker;
  const base = new URL("vendor/tesseract/", location.href).href;
  if (!window.Tesseract) await loadScript(base + "tesseract.min.js");
  IMP.worker = await Tesseract.createWorker("deu", 1, {
    workerPath: base + "worker.min.js",
    corePath: base,
    langPath: base + "lang",
    gzip: true,
    logger: (m) => {
      if (m.status === "recognizing text") impStatus(`Text wird erkannt … ${Math.round(m.progress * 100)} %`);
    },
  });
  await IMP.worker.setParameters({ tessedit_pageseg_mode: "6", preserve_interword_spaces: "1" });
  return IMP.worker;
}

async function prepareImage(file) {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  const scale = Math.min(2400 / Math.max(bmp.width, bmp.height), 3);
  const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0, w, h);
  // Graustufen + Kontrast strecken
  const img = ctx.getImageData(0, 0, w, h), d = img.data;
  let lo = 255, hi = 0;
  for (let i = 0; i < d.length; i += 4) {
    const g = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    d[i] = g;
    if (g < lo) lo = g;
    if (g > hi) hi = g;
  }
  const span = Math.max(1, hi - lo);
  for (let i = 0; i < d.length; i += 4) { const v = ((d[i] - lo) / span) * 255; d[i] = d[i + 1] = d[i + 2] = v; }
  ctx.putImageData(img, 0, 0);
  return c;
}

// ---------- Oberfläche ----------
const $ = (id) => document.getElementById(id);
function impStatus(msg) { const el = $("impStatus"); el.hidden = !msg; el.textContent = msg || ""; }

function openImport() {
  $("impMonth").value = `${state.year}-${pad(state.month + 1)}`;
  $("impStart").hidden = false;
  $("impReview").hidden = true;
  impStatus(null);
  $("importer").hidden = false;
}
function closeImport() { $("importer").hidden = true; }

async function onPhoto(file) {
  if (!file) return;
  const [y, m] = ($("impMonth").value || `${state.year}-${pad(state.month + 1)}`).split("-").map(Number);
  IMP.year = y; IMP.month = m - 1;
  $("impStart").hidden = true;
  try {
    impStatus("Bild wird vorbereitet …");
    const canvas = await prepareImage(file);
    impStatus("Texterkennung wird geladen (beim ersten Mal etwas länger) …");
    const worker = await getWorker();
    impStatus("Text wird erkannt …");
    const { data } = await worker.recognize(canvas);
    IMP.text = data.text || "";
    IMP.result = parseRoster(data, IMP.year, IMP.month);
    // Kalender für den Monat laden, damit vorhandene Schichten angezeigt werden
    state.year = IMP.year; state.month = IMP.month;
    impStatus("Kalender wird geladen …");
    await loadMonth();
    if (IMP.imgUrl) URL.revokeObjectURL(IMP.imgUrl);
    IMP.imgUrl = URL.createObjectURL(file);
    impStatus(null);
    buildReview();
  } catch (e) {
    console.error(e);
    impStatus("Das hat nicht geklappt. Bitte nochmal versuchen, am besten mit einem geraden, hellen Foto.");
    $("impStart").hidden = false;
  }
}

const OPTIONS = [["", "– nicht ändern –"], ["frueh", "Früh"], ["spaet", "Spät"], ["nacht", "Nacht"], ["urlaub", "Urlaub"], ["frei", "Frei (Schicht löschen)"]];

function buildReview() {
  const { found, mode } = IMP.result;
  const daysInMonth = new Date(Date.UTC(IMP.year, IMP.month + 1, 0)).getUTCDate();
  const recognized = Object.values(found).filter((k) => k !== "frei").length;
  $("impPhoto").src = IMP.imgUrl;
  $("impSummary").textContent =
    mode === "nichts" ? "Auf dem Foto wurden keine Schichten erkannt. Du kannst sie unten trotzdem von Hand auswählen."
    : mode === "reihenfolge" ? `${recognized} Schichten erkannt, aber ohne Datum. Sie sind der Reihe nach ab dem 1. ${MONTHS[IMP.month]} eingetragen. Bitte besonders genau prüfen.`
    : `${recognized} Schichten erkannt. Bitte mit dem Foto vergleichen und falls nötig ändern.`;
  $("impRaw").textContent = IMP.text || "(kein Text)";
  const list = $("impList");
  list.innerHTML = "";
  for (let d = 1; d <= daysInMonth; d++) {
    const day = `${IMP.year}-${pad(IMP.month + 1)}-${pad(d)}`;
    const row = document.createElement("label");
    row.className = "imp-row";
    const now = [...new Set((state.byDay[day] || []).map((x) => SHIFTS[x.key].label))].join(", ");
    row.innerHTML = `<span class="imp-day">${WEEKDAYS_LONG[parse(day).getUTCDay()].slice(0, 2)} ${d}.</span>
      <span class="imp-now">${now ? "jetzt: " + now : ""}</span>`;
    const sel = document.createElement("select");
    sel.dataset.day = day;
    for (const [v, t] of OPTIONS) sel.add(new Option(t, v));
    const pre = found[day];
    sel.value = pre && pre !== "frei" ? pre : "";
    const mark = () => { row.className = "imp-row" + (sel.value ? " set " + (SHIFTS[sel.value]?.cls || "frei") : ""); updateApplyCount(); };
    sel.addEventListener("change", mark);
    row.appendChild(sel);
    list.appendChild(row);
    mark();
  }
  $("impReview").hidden = false;
}

function reviewChoices() {
  return [...document.querySelectorAll("#impList select")].filter((s) => s.value).map((s) => ({ day: s.dataset.day, key: s.value }));
}
function updateApplyCount() {
  const n = reviewChoices().length;
  $("impApply").textContent = n ? `${n} Tage in den Kalender eintragen` : "Nichts ausgewählt";
  $("impApply").disabled = !n;
}

async function applyImport() {
  const choices = reviewChoices();
  if (!choices.length) return;
  $("impApply").disabled = true;
  setBusy(true);
  let done = 0, failed = 0;
  const step = () => impStatus(`Wird eingetragen … ${done} von ${choices.length}`);
  try {
    // Urlaubstage zu zusammenhängenden Zeiträumen zusammenfassen
    const vac = choices.filter((c) => c.key === "urlaub" && !(state.byDay[c.day] || []).some((x) => x.key === "urlaub")).map((c) => c.day).sort();
    const runs = [];
    for (const d of vac) {
      const last = runs[runs.length - 1];
      if (last && addDays(last[1], 1) === d) last[1] = d; else runs.push([d, d]);
    }
    for (const c of choices) {
      step();
      try {
        if (c.key === "urlaub") { done++; continue; }
        const existing = (state.byDay[c.day] || []).filter((x) => WORK_SHIFTS.includes(x.key));
        if (c.key !== "frei" && existing.length === 1 && existing[0].key === c.key) { done++; continue; }
        for (const x of existing) await api("DELETE", "/events/" + encodeURIComponent(x.ev.id));
        if (c.key !== "frei") await api("POST", "/events", eventBody(c.key, c.day));
        done++;
      } catch (e) { if (e.message === "login") throw e; failed++; }
    }
    for (const [a, b] of runs) {
      try { await api("POST", "/events", eventBody("urlaub", a, b)); } catch (e) { if (e.message === "login") throw e; failed++; }
    }
    impStatus(null);
    closeImport();
    toast(failed ? `Fertig, aber ${failed} Einträge hat es nicht geklappt` : `${choices.length} Tage eingetragen`);
  } catch (e) {
    if (e.message === "login") { impStatus(null); closeImport(); toast("Bitte zuerst mit Google verbinden"); }
    else impStatus("Eintragen hat nicht geklappt.");
  } finally {
    setBusy(false);
    $("impApply").disabled = false;
    await loadMonth();
  }
}

function initImport() {
  $("importBtn").addEventListener("click", openImport);
  $("impPick").addEventListener("click", () => $("photoInput").click());
  $("photoInput").addEventListener("change", (e) => { const f = e.target.files[0]; e.target.value = ""; onPhoto(f); });
  $("impCancel").addEventListener("click", closeImport);
  $("impCancel2").addEventListener("click", closeImport);
  $("impApply").addEventListener("click", applyImport);
}
initImport();
