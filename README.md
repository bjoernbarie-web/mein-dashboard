# Mein Dashboard

Das Dashboard zeigt eine Kalenderwoche, Notion-Aufgaben und -Notizen, eine lokale Einkaufsliste, Marktwerte und das Wetter am eigenen Standort. Vorhandene lokale Aufgaben sind im Abschnitt **Lokale Aufgaben** verfügbar.

## Start

Mit Node.js 24 oder neuer und ohne zusätzliche Pakete:

```sh
node server.mjs
```

Der Server verwendet standardmäßig Port 3000. Für eine dauerhafte Bereitstellung einen Node.js-Host mit HTTPS und ausgehendem HTTPS-Zugriff verwenden. GitHub Pages kann HTML, CSS und JavaScript ausliefern. Die Routen für Marktwerte und Notion benötigen den Node.js-Server.

### Bestehende GitHub-Pages-Adresse verwenden

Das Frontend kann auf GitHub Pages bleiben und einen separaten HTTPS-Server verwenden. Dazu die API-Origin (zum Beispiel `https://api.example.org`, ohne Pfad und abschließenden Schrägstrich) in `index.html` als Inhalt des Meta-Tags `dashboard-api-origin` eintragen. Auf dem Server `DASHBOARD_WEB_ORIGIN=https://bjoernbarie-web.github.io` setzen. Die Google-Anmeldung läuft damit weiterhin über dieselbe Browser-Origin und die lokalen Listen behalten ihre Daten. Bei einer gemeinsamen Bereitstellung von Frontend und API bleibt das Meta-Tag leer.

Falls der Node.js-Host einen ausgehenden Proxy und eine eigene Zertifizierungsstelle erfordert, kann Node mit `NODE_USE_ENV_PROXY=1` und dem Pfad zur vertrauenswürdigen Zertifizierungsstelle in `NODE_EXTRA_CA_CERTS` gestartet werden.

## Google Kalender

Die vorhandene Google-OAuth-Client-ID bleibt in Gebrauch. Bei einem neuen Host dessen Origin in der Google Cloud Console unter **Autorisierte JavaScript-Quellen** für diesen Client ergänzen. Das Dashboard ruft den Hauptkalender und die in Google Kalender eingeblendeten Kalender mit Lesezugriff ab. Serientermine werden für die angezeigte Woche aufgelöst. Die Kalenderwoche und Uhrzeiten richten sich nach der Zeitzone des Browsers.

## Notion

Eine private Notion-Seite für das Dashboard anlegen oder auswählen und mit einer internen Integration teilen. Die Integration benötigt Berechtigungen zum Lesen, Einfügen und Aktualisieren von Inhalten. Auf dem Server diese Umgebungsvariablen setzen:

| Variable | Wert |
| --- | --- |
| `NOTION_TOKEN` | Token der internen Integration |
| `NOTION_PAGE_ID` | ID der freigegebenen Seite |
| `DASHBOARD_ACCESS_CODE` | Zufälliger Zugangscode mit mindestens 24 Zeichen, etwa mit `openssl rand -hex 32` erzeugt |

Den Server neu starten und im Dashboard unter **Aufgaben in Notion → Verbinden** den Zugangscode eingeben. Direkte Notion-To-do-Blöcke erscheinen als Aufgaben und direkte Absätze als Notizen. Neue Aufgaben, abgehakte Aufgaben und neue Notizen werden auf derselben Seite gespeichert. Der Notion-Token bleibt auf dem Server. Der Zugangscode bleibt im Arbeitsspeicher des Browsers bis zum Neuladen der Seite.

## Datenquellen

DAX, MSCI World und Dow Jones verwenden die angezeigten Indexstände von finanzen.net. Gold API liefert den Goldpreis in USD pro Feinunze. Der Schätzwert für 20 g Feingold verwendet den zuletzt verfügbaren EZB-Referenzkurs von Frankfurter sowie 31,1034768 g pro Feinunze. Die Karten zeigen den Zeitstempel der Datenquelle. Marktwerte werden serverseitig eine Minute zwischengespeichert. Open-Meteo liefert das Wetter nach Freigabe des Browserstandorts.
