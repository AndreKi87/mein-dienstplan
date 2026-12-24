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
    const codeLines = lines.filter((l) => l.some((x) => x.type === "code")).length;
    // nur bei einem Plan für eine Person; bei Tabellen mit vielen Namen wäre das Raten
    if (seq.length >= 7 && seq.length <= daysInMonth + 3 && codeLines <= 4) {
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
  const big = Math.max(bmp.width, bmp.height);
  const scale = big < 2400 ? Math.min(2400 / big, 3) : Math.min(1, 4000 / big);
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

// ---------- Tabelle mit vielen Personen: nur Sandras Zeile lesen ----------
// Sucht den Namen (Einstellungen) im Bild, erkennt die Spaltenlinien in den Nachbarzeilen
// und liest dann jede Zelle von Sandras Zeile einzeln.
function grayOf(canvas) {
  const { width: w, height: h } = canvas;
  const d = canvas.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, w, h).data;
  const g = new Uint8Array(w * h);
  for (let i = 0, j = 0; j < g.length; i += 4, j++) g[j] = d[i];
  return { w, h, g };
}

function editDistance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

function findNameWord(data) {
  const name = normTok(SETTINGS_NAME());
  if (!name) return null;
  for (const ln of data.lines || []) {
    const words = ln.words || [];
    const hit = words.find((w) => { const t = normTok(w.text || ""); return t.includes(name) || (name.length >= 5 && editDistance(t, name) <= 1); });
    if (hit) {
      const right = Math.max(...words.filter((w) => w.bbox.x1 <= hit.bbox.x1 + 5).map((w) => w.bbox.x1));
      return { bbox: hit.bbox, right };
    }
  }
  return null;
}

// Schrift-Flecken in einem waagerechten Streifen finden. Hintergrund = Median je Spalte
// (geglättet), Schrift = deutlich hellere oder dunklere Pixel. Funktioniert bei farbigen Zellen.
function rowBlobs(img, y0, y1, xFrom) {
  const { w, g } = img;
  const H = y1 - y0, W = w - xFrom;
  const colMed = new Float32Array(W);
  const tmp = new Array(H);
  for (let x = 0; x < W; x++) {
    for (let y = 0; y < H; y++) tmp[y] = g[(y0 + y) * w + xFrom + x];
    tmp.sort((p, q) => p - q);
    colMed[x] = tmp[H >> 1];
  }
  const R = 20, bg = new Float32Array(W), win = [];
  for (let x = 0; x < W; x++) {
    win.length = 0;
    for (let k = Math.max(0, x - R); k <= Math.min(W - 1, x + R); k++) win.push(colMed[k]);
    win.sort((p, q) => p - q);
    bg[x] = win[win.length >> 1];
  }
  const mask = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++)
    if (Math.abs(g[(y0 + y) * w + xFrom + x] - bg[x]) > 50) mask[y * W + x] = 1;
  // senkrechte Tabellenlinien entfernen (Spalte fast durchgehend „Schrift“)
  for (let x = 0; x < W; x++) {
    let c = 0;
    for (let y = 0; y < H; y++) c += mask[y * W + x];
    if (c > H * 0.85) for (let y = 0; y < H; y++) mask[y * W + x] = 0;
  }
  const seen = new Uint8Array(W * H), blobs = [], stack = [];
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i] || seen[i]) continue;
    let n = 0, bx0 = W, bx1 = 0, by0 = H, by1 = 0;
    stack.push(i); seen[i] = 1;
    while (stack.length) {
      const j = stack.pop(), x = j % W, y = (j / W) | 0;
      n++; if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
        const k = yy * W + xx;
        if (mask[k] && !seen[k]) { seen[k] = 1; stack.push(k); }
      }
    }
    if (n >= 6) blobs.push({ x0: bx0 + xFrom, x1: bx1 + xFrom, y0: by0 + y0, y1: by1 + y0, n, cx: (bx0 + bx1) / 2 + xFrom });
  }
  return { blobs, bg, xFrom };
}

// Zellen-Bild für die Texterkennung: Schrift schwarz auf weiß, 48 px hoch
function blobCanvas(img, bg, xFrom, x0, x1, y0, y1) {
  const { w, g } = img;
  const pad = 14, scale = 40 / (y1 - y0 + 1);
  const cw = Math.round((x1 - x0 + 1) * scale) + pad * 2, ch = 40 + pad * 2;
  const ink = new Uint8Array(cw * ch);
  for (let yy = 0; yy < ch; yy++) for (let xx = 0; xx < cw; xx++) {
    const sx = Math.round(x0 + (xx - pad) / scale), sy = Math.round(y0 + (yy - pad) / scale);
    if (sx >= x0 - 1 && sx <= x1 + 1 && sy >= y0 - 1 && sy <= y1 + 1 && Math.abs(g[sy * w + sx] - bg[sx - xFrom]) > 35) ink[yy * cw + xx] = 1;
  }
  // Striche etwas dicker machen, damit dünne Bildschirmschrift durchgehend ist
  const c = document.createElement("canvas");
  c.width = cw; c.height = ch;
  const ctx = c.getContext("2d");
  const id = ctx.createImageData(cw, ch);
  for (let yy = 0; yy < ch; yy++) for (let xx = 0; xx < cw; xx++) {
    let on = 0;
    for (let dy = -1; dy <= 1 && !on; dy++) for (let dx = -1; dx <= 1 && !on; dx++) {
      const X = xx + dx, Y = yy + dy;
      if (X >= 0 && Y >= 0 && X < cw && Y < ch && ink[Y * cw + X]) on = 1;
    }
    const k = (yy * cw + xx) * 4, v = on ? 0 : 255;
    id.data[k] = id.data[k + 1] = id.data[k + 2] = v; id.data[k + 3] = 255;
  }
  ctx.putImageData(id, 0, 0);
  return c;
}

const median = (arr) => { const s = [...arr].sort((p, q) => p - q); return s[Math.floor(s.length / 2)]; };

async function readNameRow(canvas, data, worker, year, month) {
  const hit = findNameWord(data);
  if (!hit) return null;
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const img = grayOf(canvas);
  const nameH = hit.bbox.y1 - hit.bbox.y0;
  const cy = (hit.bbox.y0 + hit.bbox.y1) / 2;
  // 1. Grob: Streifen in Höhe des Namens, Flecken rechts vom Namen
  let y0 = Math.max(0, Math.round(cy - nameH * 0.6)), y1 = Math.min(img.h, Math.round(cy + nameH * 0.6));
  let { blobs, bg, xFrom } = rowBlobs(img, y0, y1, Math.round(hit.right + 2));
  const tall = (b) => b.y1 - b.y0 + 1;
  // senkrechte Linien und waagerechte Linien/Ränder (sehr breit, flach) weg
  const flat = (b) => b.x1 - b.x0 > (y1 - y0) * 2.5;
  blobs = blobs.filter((b) => !(b.x1 - b.x0 < 4 && tall(b) > (y1 - y0) * 0.8) && !flat(b)).sort((p, q) => p.cx - q.cx);
  // Rest des Namens (z. B. Vorname) überspringen: Flecken direkt hinter dem Namen ohne große Lücke
  const h0 = median(blobs.filter((b) => tall(b) > (y1 - y0) * 0.3).map(tall).concat([nameH * 0.5]));
  let edge = hit.right;
  while (blobs.length && blobs[0].x0 - edge < h0 * 1.5 && blobs[0].x0 < hit.right + h0 * 8) { edge = Math.max(edge, blobs[0].x1); blobs.shift(); }
  const letters = blobs.filter((b) => tall(b) > (y1 - y0) * 0.35);
  if (letters.length < 3) return null;
  const textH = median(letters.map(tall));
  // 2. Fein: Streifen genau auf Buchstabenhöhe, damit Tabellenlinien oben/unten draußen bleiben
  const ly = median(letters.map((b) => (b.y0 + b.y1) / 2));
  y0 = Math.max(0, Math.round(ly - textH * 0.75)); y1 = Math.min(img.h, Math.round(ly + textH * 0.75));
  ({ blobs, bg, xFrom } = rowBlobs(img, y0, y1, Math.round(edge + textH * 0.5)));
  // dünne senkrechte Striche = Tabellenlinien, sehr breite Flecken = Ränder
  blobs = blobs.filter((b) => !(b.x1 - b.x0 > textH * 3)).sort((p, q) => p.cx - q.cx);
  if (blobs.length < 3) return null;
  // Teile eines Buchstabens zusammenfassen (dünne Schrift zerfällt manchmal in Stücke)
  const merged = [];
  for (const b of blobs) {
    const last = merged[merged.length - 1];
    if (last && b.x0 - last.x1 < textH * 0.35) { last.x1 = Math.max(last.x1, b.x1); last.y0 = Math.min(last.y0, b.y0); last.y1 = Math.max(last.y1, b.y1); last.cx = (last.x0 + last.x1) / 2; }
    else merged.push({ ...b });
  }
  blobs = merged.filter((b) => !(b.x1 - b.x0 + 1 < textH * 0.3 && tall(b) > textH * 0.7));
  if (blobs.length < 3) return null;
  // 3. Spaltenbreite: typischer Abstand benachbarter Flecken (Punkte in leeren Zellen helfen dabei)
  const big = blobs.filter((b) => tall(b) >= textH * 0.6);
  const diffs = big.slice(1).map((b, i) => b.cx - big[i].cx).filter((d) => d > textH * 1.5);
  if (diffs.length < 2) return null;
  const minD = Math.min(...diffs);
  let P = median(diffs.filter((d) => d < minD * 1.5));
  let c0 = big[0].cx;
  // Spalte je Fleck; einmal nachjustieren (Ausgleichsgerade), falls das Foto leicht verzerrt ist
  for (let pass = 0; pass < 2; pass++) {
    for (const b of blobs) b.col = Math.round((b.cx - c0) / P);
    const n = blobs.length, sx = blobs.reduce((t, b) => t + b.col, 0), sy = blobs.reduce((t, b) => t + b.cx, 0);
    const sxx = blobs.reduce((t, b) => t + b.col * b.col, 0), sxy = blobs.reduce((t, b) => t + b.col * b.cx, 0);
    const den = n * sxx - sx * sx;
    if (den > 0) { P = (n * sxy - sx * sy) / den; c0 = (sy - P * sx) / n; }
  }
  const groups = [];
  for (const b of blobs) {
    const gr = groups.find((x) => x.col === b.col);
    if (gr) { gr.x0 = Math.min(gr.x0, b.x0); gr.x1 = Math.max(gr.x1, b.x1); gr.y0 = Math.min(gr.y0, b.y0); gr.y1 = Math.max(gr.y1, b.y1); }
    else groups.push({ ...b });
  }
  // 4. Erste Spalte = Tag 1 (lässt sich in der Prüfliste verschieben)
  const minCol = Math.min(...groups.map((x) => x.col));
  let lastIdx = 0;
  for (const gr of groups) { gr.col -= minCol; lastIdx = Math.max(lastIdx, gr.col); }
  const shift = lastIdx >= daysInMonth ? lastIdx - daysInMonth + 1 : 0;

  const codes = codeTable();
  const chars = [...new Set(Object.keys(codes).filter((k) => /^[a-z0-9]{1,3}$/.test(k)).join("").split(""))];
  const whitelist = [...new Set(chars.flatMap((ch) => [ch, ch.toUpperCase()]))].join("");
  await worker.setParameters({ tessedit_pageseg_mode: "8", tessedit_char_whitelist: whitelist });
  const found = {};
  try {
    let i = 0;
    for (const gr of groups) {
      i++;
      const day = gr.col + 1 - shift;
      if (day < 1 || day > daysInMonth) continue;
      if (gr.y1 - gr.y0 + 1 < textH * 0.55) continue;     // Punkt = leer
      impStatus(`Zeile „${SETTINGS_NAME()}“ wird gelesen … ${Math.round((i / groups.length) * 100)} %`);
      const c = blobCanvas(img, bg, xFrom, gr.x0, gr.x1, gr.y0, gr.y1);
      let hits = [];
      // mehrere Leseversuche, bis ein bekanntes Kürzel herauskommt
      for (const [psm, wl] of [["8", whitelist], ["10", whitelist], ["7", whitelist], ["10", ""]]) {
        await worker.setParameters({ tessedit_pageseg_mode: psm, tessedit_char_whitelist: wl });
        const { data: cd } = await worker.recognize(c);
        hits = wordCodes((cd.text || "").trim(), codes);
        if (hits.length) break;
      }
      if (hits.length) found[`${year}-${pad(month + 1)}-${pad(day)}`] = hits[0].key;
    }
  } finally {
    await worker.setParameters({ tessedit_pageseg_mode: "6", tessedit_char_whitelist: "" });
  }
  return Object.keys(found).length >= 3 ? { found, mode: "zeile" } : null;
}

// ---------- Oberfläche ----------
const $ = (id) => document.getElementById(id);
function impStatus(msg) { const el = $("impStatus"); el.hidden = !msg; el.textContent = msg || ""; }

function openImport() {
  $("impStart").hidden = false;
  $("impReview").hidden = true;
  impStatus(null);
  $("importer").hidden = false;
}
function closeImport() { $("importer").hidden = true; }

// Monat aus dem Text erkennen: Monatsname (z. B. "Monat: JANUAR", "März 2027") oder Datumsangaben 01.03.
const MONTH_WORDS = ["januar", "februar", "marz|maerz", "april", "mai", "juni", "juli", "august", "september", "oktober", "november", "dezember"];
function detectMonth(text) {
  const t = (text || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  let month = -1;
  let best = Infinity;
  MONTH_WORDS.forEach((w, i) => {
    const m = new RegExp(`\\b(${w})\\b`).exec(t);
    if (m && m.index < best) { best = m.index; month = i; }
  });
  if (month < 0) {
    // häufigster Monat in Datumsangaben wie 14.03. oder 14.03.2027
    const count = {};
    for (const m of t.matchAll(/\b(\d{1,2})\.(\d{1,2})\.(\d{2,4})?/g)) {
      const mo = +m[2] - 1;
      if (+m[1] >= 1 && +m[1] <= 31 && mo >= 0 && mo < 12) count[mo] = (count[mo] || 0) + 1;
    }
    const top = Object.entries(count).sort((p, q) => q[1] - p[1])[0];
    if (top && top[1] >= 3) month = +top[0];
  }
  if (month < 0) return null;
  const ym = /\b(20\d\d)\b/.exec(t);
  let year;
  if (ym) year = +ym[1];
  else {
    // ohne Jahr: der nächstgelegene passende Monat (Pläne sind meist für bald)
    const now = todayStr(), cy = +now.slice(0, 4), cm = +now.slice(5, 7) - 1;
    year = month < cm - 2 ? cy + 1 : cy;
  }
  return { year, month };
}

async function onPhoto(file) {
  if (!file) return;
  $("impStart").hidden = true;
  try {
    impStatus("Bild wird vorbereitet …");
    const canvas = await prepareImage(file);
    impStatus("Texterkennung wird geladen (beim ersten Mal etwas länger) …");
    const worker = await getWorker();
    // 1. Namen und Monat suchen (linker Bildteil, verstreuter Text)
    impStatus(`Suche „${SETTINGS_NAME()}“ …`);
    const left = document.createElement("canvas");
    left.width = Math.round(canvas.width * 0.45); left.height = canvas.height;
    left.getContext("2d").drawImage(canvas, 0, 0);
    await worker.setParameters({ tessedit_pageseg_mode: "11" });
    const { data: names } = await worker.recognize(left);
    await worker.setParameters({ tessedit_pageseg_mode: "6" });
    IMP.text = names.text || "";
    let full = null;
    let ym = detectMonth(IMP.text);
    if (!ym) {
      impStatus("Text wird erkannt …");
      full = (await worker.recognize(canvas)).data;
      ym = detectMonth(full.text);
    }
    IMP.detected = !!ym;
    if (!ym) ym = { year: state.year, month: state.month };
    IMP.year = ym.year; IMP.month = ym.month;
    // 2. Zeile mit dem Namen lesen; sonst ganzer Text (Liste mit Datum oder Tabelle für eine Person)
    IMP.result = await readNameRow(canvas, names, worker, IMP.year, IMP.month);
    if (!IMP.result) {
      impStatus("Text wird erkannt …");
      if (!full) full = (await worker.recognize(canvas)).data;
      IMP.text = full.text || "";
      IMP.result = parseRoster(full, IMP.year, IMP.month);
    }
    // Ergebnis nach Tag im Monat merken, damit sich der Monat in der Prüfliste noch ändern lässt
    IMP.byDayNum = {}; IMP.byDayNumEdited = false;
    for (const [day, key] of Object.entries(IMP.result.found)) IMP.byDayNum[+day.slice(8, 10)] = key;
    if (IMP.imgUrl) URL.revokeObjectURL(IMP.imgUrl);
    IMP.imgUrl = URL.createObjectURL(file);
    await showReviewMonth();
  } catch (e) {
    console.error(e);
    impStatus("Das hat nicht geklappt. Bitte nochmal versuchen, am besten mit einem geraden, hellen Foto.");
    $("impStart").hidden = false;
  }
}

// Kalender für den Monat laden (vorhandene Schichten anzeigen), dann Prüfliste aufbauen
async function showReviewMonth() {
  state.year = IMP.year; state.month = IMP.month;
  impStatus("Kalender wird geladen …");
  await loadMonth();
  impStatus(null);
  $("impMonth").value = `${IMP.year}-${pad(IMP.month + 1)}`;
  buildReview();
}

const OPTIONS = [["", "– nicht ändern –"], ["frueh", "Früh"], ["spaet", "Spät"], ["nacht", "Nacht"], ["urlaub", "Urlaub"], ["fb", "Fortbildung (FB)"], ["frei", "Frei (Schicht löschen)"]];

function buildReview() {
  const { mode } = IMP.result;
  const found = {};
  for (const [d, key] of Object.entries(IMP.byDayNum)) found[`${IMP.year}-${pad(IMP.month + 1)}-${pad(+d)}`] = key;
  const daysInMonth = new Date(Date.UTC(IMP.year, IMP.month + 1, 0)).getUTCDate();
  const recognized = Object.values(found).filter((k) => k !== "frei").length;
  $("impPhoto").src = IMP.imgUrl;
  $("impSummary").textContent =
    (IMP.detected ? `Plan für ${MONTHS[IMP.month]} ${IMP.year}. ` : "Monat nicht erkannt, bitte unten prüfen. ") +
    (mode === "nichts" ? `Auf dem Foto wurden keine Schichten erkannt. Bei einer Tabelle mit allen Kolleginnen muss der Name „${SETTINGS_NAME()}“ (Einstellungen) lesbar sein. Du kannst die Schichten unten auch von Hand auswählen.`
    : mode === "zeile" ? `${recognized} Schichten in der Zeile „${SETTINGS_NAME()}“ erkannt. Bitte mit dem Foto vergleichen und falls nötig ändern.`
    : mode === "reihenfolge" ? `${recognized} Schichten erkannt, aber ohne Datum. Sie sind der Reihe nach ab dem 1. ${MONTHS[IMP.month]} eingetragen. Bitte besonders genau prüfen.`
    : `${recognized} Schichten erkannt. Bitte mit dem Foto vergleichen und falls nötig ändern.`);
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
    sel.value = pre && (pre !== "frei" || IMP.byDayNumEdited) ? pre : "";
    const mark = () => { row.className = "imp-row" + (sel.value ? " set " + (SHIFTS[sel.value]?.cls || "frei") : ""); updateApplyCount(); };
    sel.addEventListener("change", mark);
    row.appendChild(sel);
    list.appendChild(row);
    mark();
  }
  $("impReview").hidden = false;
}

// Falls die Spalten um einen Tag verrutscht sind: alle Auswahlen verschieben
function shiftReview(delta) {
  const sels = [...document.querySelectorAll("#impList select")];
  const vals = sels.map((x) => x.value);
  sels.forEach((x, i) => { x.value = vals[i - delta] ?? ""; x.dispatchEvent(new Event("change")); });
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
        if (c.key === "fb" && (state.byDay[c.day] || []).some((x) => x.key === "fb")) { done++; continue; }
        const existing = replaceable(c.day);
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
  $("impMonth").addEventListener("change", () => {
    const [y, m] = ($("impMonth").value || "").split("-").map(Number);
    if (!y || !m) return;
    // aktuelle Auswahl (inkl. Änderungen) behalten
    IMP.byDayNum = {};
    for (const c of document.querySelectorAll("#impList select")) if (c.value) IMP.byDayNum[+c.dataset.day.slice(8, 10)] = c.value;
    IMP.year = y; IMP.month = m - 1; IMP.detected = true; IMP.byDayNumEdited = true;
    showReviewMonth();
  });
  $("impEarlier").addEventListener("click", () => shiftReview(-1));
  $("impLater").addEventListener("click", () => shiftReview(1));
}
initImport();
