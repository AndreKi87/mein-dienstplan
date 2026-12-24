// Einstellungen der Dienstplan-App.
// clientId: kommt aus der Google Cloud Console (siehe ANLEITUNG.md, Schritt 3).
// Solange clientId leer ist, läuft die App im Demo-Modus und speichert nur auf dem Gerät.
window.DIENSTPLAN_CONFIG = {
  clientId: "144680530769-vfevb4iu64imqid4jqg77q8m0tc9raq7.apps.googleusercontent.com",
  calendarId: "56e97742efdca87c093ab41b62487122fb9868999239060caaebe1f2928dd928@group.calendar.google.com",
  timeZone: "Europe/Berlin",
  // true erst, wenn https://andreki87.github.io/mein-dienstplan/ in der Google Cloud Console
  // beim OAuth-Client unter "Autorisierte Weiterleitungs-URIs" eingetragen ist (stille Anmeldung).
  silentRedirect: false,
};
