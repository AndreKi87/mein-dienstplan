# Dienstplan Sandra – Einrichtung

Die App ist eine Webseite, die man auf dem Android-Handy wie eine App auf den Startbildschirm legt.
Sie trägt Schichten direkt in den Google-Kalender **„Dienstplan Sandra“** ein, mit genau den bekannten Titeln und Zeiten:

| Schicht | Titel im Kalender | Zeit |
|---|---|---|
| Früh | Frühdienst Sandra | 06:30 – 14:00 |
| Spät | Spätdienst Sandra | 12:30 – 20:15 |
| Nacht | Nachtdienst Sandra | 19:45 – 06:45 (nächster Tag) |
| Urlaub | Urlaub Sandra | ganztägig, auch mehrere Tage |
| FB | Fortbildung Sandra (FB) | ganztägig, auch mehrere Tage |

## So wird sie bedient

- **Tag antippen:** Früh, Spät, Nacht oder Urlaub wählen. Vorhandene Einträge stehen oben und lassen sich löschen.
- **Schnell eintragen:** Unten z. B. „Früh“ antippen, dann nacheinander alle Früh-Tage antippen. „Frei“ löscht die Schicht an einem Tag. Nochmal auf den Knopf tippen beendet das.
- Eine neue Schicht am selben Tag ersetzt die alte (z. B. Früh → Spät).
- **Dienstwochenenden:** Jedes zweite Wochenende zeigt die App gestrichelt „Dienst“, solange dort noch keine Schicht steht (nur in der App, nicht im Google-Kalender). Rhythmus in den Einstellungen änderbar.
- Auf den Monatsnamen tippen springt zurück zum heutigen Monat.
- **📷 Foto-Import:** Monat wählen, Papier-Dienstplan fotografieren. Die Schichten werden im Handy erkannt (nichts wird hochgeladen). Danach kommt eine Liste aller Tage zum Prüfen, erst „Eintragen“ schreibt in den Kalender. Klappt am besten mit geradem, hellem Foto von nur einem Monat. Erkannt werden:
  - **Dienstplan-Programm mit allen Kolleginnen** (wie auf der Station): Die App sucht den Namen aus den Einstellungen (Standard „Sandra“) und liest nur diese Zeile. Am zuverlässigsten, wenn Sandras Zeile im Programm angeklickt (blau markiert) ist und der ganze Monat aufs Foto passt.
  - Listen (Datum + Kürzel) und Tabellen für eine Person (Tage 1–31 oben, Kürzel darunter).
  - Sind die Tage um einen verrutscht, helfen in der Prüfliste die Knöpfe „alles 1 Tag früher/später“.
- **⚙ Einstellungen:** Titel, Beginn und Ende jeder Schicht ändern sowie die Kürzel, die auf dem Papierplan stehen (z. B. „F, FD“). Gilt für neue Einträge und wird auf dem jeweiligen Handy gespeichert.

---

## Einmalige Einrichtung (ca. 15 Minuten, am PC)

### Schritt 1: Leeres Repository auf GitHub anlegen
1. <https://github.com/new> öffnen.
2. Name: `mein-dienstplan` (schon erledigt), Sichtbarkeit **Public** (nur dann ist die Webseite kostenlos; im Code stehen keine Passwörter und keine Termine).
3. Nichts ankreuzen (kein README), **Create repository**.
4. Claude Bescheid geben. Claude lädt die App hoch und schaltet die Webseite ein.
   Adresse danach: **https://andreki87.github.io/mein-dienstplan/**

### Schritt 2: Google-Projekt anlegen
1. <https://console.cloud.google.com> öffnen, mit **deinem** Google-Konto (dem, dem der Kalender „Dienstplan Sandra“ gehört).
2. Oben links auf die Projektauswahl → **Neues Projekt** → Name `Dienstplan` → Erstellen. Danach sicherstellen, dass dieses Projekt oben ausgewählt ist.
3. Ins Suchfeld oben **Google Calendar API** eingeben → öffnen → **Aktivieren**.

### Schritt 3: Anmeldung einrichten
1. Ins Suchfeld **Google Auth Platform** eingeben → öffnen → **Jetzt starten**.
   - App-Name: `Dienstplan Sandra`, Support-E-Mail: deine Adresse → Weiter
   - Zielgruppe: **Extern** → Weiter
   - Kontakt-E-Mail: deine Adresse → Weiter → Zustimmen → **Erstellen**
2. Links **Zielgruppe** → unter „Testnutzer“ **Add users** → deine Gmail-Adresse und Sandras Gmail-Adresse eintragen → Speichern.
3. Links **Clients** → **Client erstellen**
   - Anwendungstyp: **Webanwendung**, Name: `Dienstplan`
   - Unter **Autorisierte JavaScript-Quellen** → URI hinzufügen: `https://andreki87.github.io`
   - **Erstellen**
4. Die angezeigte **Client-ID** kopieren (endet auf `.apps.googleusercontent.com`) und Claude schicken.
   Die Client-ID ist kein Geheimnis. Das „Clientschlüssel“/„Client secret“ wird **nicht** gebraucht.

### Schritt 4: Sandra Schreibrechte geben (falls noch nicht)
Der Kalender gehört deinem Konto. Damit Sandra mit **ihrem** Konto eintragen kann:
Google Kalender am PC → links bei „Dienstplan Sandra“ auf ⋮ → **Einstellungen und Freigabe** →
„Für bestimmte Personen freigeben“ → Sandras Adresse → **Änderungen an Terminen vornehmen**.

### Schritt 5: Auf Sandras Handy
1. In Chrome **https://andreki87.github.io/mein-dienstplan/** öffnen.
2. **Mit Google verbinden** → Sandras Konto wählen.
   Es erscheint „Google hat diese App nicht überprüft“. Das ist normal, weil die App nur für euch ist: **Weiter** → Zugriff auf den Kalender erlauben.
3. Chrome-Menü ⋮ → **Zum Startbildschirm hinzufügen** / **App installieren**.

**Gut zu wissen:** Google gibt der App aus Sicherheitsgründen nur für etwa eine Stunde Zugriff. Danach zeigt die App den zuletzt geladenen Stand; beim nächsten Speichern meldet sie sich kurz selbst neu an.

### Schritt 6 (empfohlen): Stille Anmeldung
Damit die App sich beim Öffnen ohne Tippen neu anmeldet:
Google Cloud Console → **Google Auth Platform** → **Clients** → Client „Dienstplan“ öffnen →
unter **Autorisierte Weiterleitungs-URIs** → URI hinzufügen: `https://andreki87.github.io/mein-dienstplan/` → **Speichern**.
Danach in `config.js` `silentRedirect: true` setzen (macht Claude).

---

## Ausprobieren ohne Google
Solange keine Client-ID eingetragen ist (oder mit `?demo=1` hinter der Adresse), läuft die App im **Demo-Modus** und speichert nur auf dem Gerät.

## Technik (für später)
Reine Webseite ohne Server: `index.html`, `style.css`, `app.js`, `import.js` (Foto-Import), Einstellungen in `config.js`.
Texterkennung: Tesseract.js 5 (Apache-2.0), mitgeliefert in `vendor/tesseract/` mit deutschen Sprachdaten.
Bei Änderungen die Versionsnummer `?v=` in `index.html` und `CACHE` in `sw.js` hochzählen.
Anmeldung über Google Identity Services, Zugriff über die Google Calendar API (Berechtigung `calendar.events`).
