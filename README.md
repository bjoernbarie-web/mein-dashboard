# Mein Dashboard

Das Dashboard läuft statisch unter [GitHub Pages](https://bjoernbarie-web.github.io/mein-dashboard/). Kalender, Wetter, Aufgaben und Einkaufsliste funktionieren dort direkt. Die lokalen Listen verwenden weiterhin die Browser-Speicherschlüssel `tasks` und `shopping`. Auf der bestehenden Adresse bleiben die vorhandenen Einträge im selben Browserprofil verfügbar.

## Kalender und Wetter

Über **Google verbinden** den Hauptkalender und die in Google Kalender eingeblendeten Kalender laden. Der Familienkalender muss dort bereits abonniert und eingeblendet sein. Der Zugriff ist lesend. Der Wochenwechsel berücksichtigt Serientermine und die Browserzeitzone. Die bestehende Google-OAuth-Client-ID bleibt in Gebrauch. Bei einem neuen Host dessen Origin in der Google Cloud Console zu den autorisierten JavaScript-Quellen hinzufügen.

Über **Meinen Standort verwenden** den Standort im Browser freigeben. Open-Meteo erhält für die Wetterabfrage auf zwei Nachkommastellen gerundete Koordinaten.

## Optionale API auf Cloudflare Workers Free

GitHub Pages liefert weiterhin das Frontend aus. Marktwerte und Notion nutzen den Worker aus `api.mjs`, sobald seine öffentliche HTTPS-Origin im Meta-Tag `dashboard-api-origin` in `index.html` gesetzt ist. Die Origin hat keinen Pfad. Solange das Meta-Tag leer ist, zeigt GitHub Pages die API-Bereiche als noch nicht eingerichtet an.

[Workers Free](https://developers.cloudflare.com/workers/platform/limits/) erlaubt 100.000 eingehende Anfragen pro Tag, 10 ms CPU-Zeit und 50 externe Subrequests pro Aufruf. Marktwerte werden auf Abruf geladen und 60 Sekunden im laufenden Worker und bis zu 60 Sekunden im Browser zwischengespeichert. Die Marktabfrage macht fünf externe Abrufe, die Notion-Liste höchstens zehn. Bei ausgeschöpftem Free-Kontingent können die API-Karten vorübergehend ausfallen. Kalender, Wetter und lokale Listen laufen unabhängig weiter. Ein kostenloser Cloudflare-Account mit eingerichteter `workers.dev`-Subdomain genügt. Die Konfiguration verwendet weder geplante Aufrufe noch Speicherprodukte oder kostenpflichtige Funktionen.

1. Im Cloudflare-Konto **Workers Free** verwenden. Im Repository mit `npx wrangler login` anmelden und mit `npx wrangler deploy` bereitstellen. Die CORS-Origin für die bestehende GitHub-Pages-Adresse steht in `wrangler.toml`.
2. Falls Notion eingerichtet werden soll, die unten beschriebenen Worker-Secrets hinterlegen.
3. Die ausgegebene HTTPS-Origin in `index.html` setzen und diese Änderung auf GitHub Pages veröffentlichen.

## Private Notion-Seite

Nach Zustimmung für diesen Zugriff eine dedizierte private Seite auswählen und ausschließlich diese Seite mit einer internen Notion-Integration verbinden. Der Integration die Inhaltsrechte **Lesen**, **Einfügen** und **Aktualisieren** geben. Zugriff auf Nutzerinformationen und Kommentare ist entbehrlich. Notion kann Seitenfreigaben an Unterseiten vererben. Die API arbeitet nur mit direkten Blöcken der konfigurierten Seite, daher am besten eine Seite ohne Unterseiten verwenden.

Die Werte einzeln mit `npx wrangler secret put NAME` hinterlegen.

| Secret | Wert |
| --- | --- |
| `NOTION_TOKEN` | Token der internen Integration |
| `NOTION_PAGE_ID` | ID der freigegebenen Seite |
| `DASHBOARD_ACCESS_CODE` | 64 zufällige Hex-Zeichen, erzeugt mit `openssl rand -hex 32` |

Im Dashboard unter **Aufgaben in Notion → Verbinden** den Zugangscode eingeben. Er bleibt bis zum Trennen oder Neuladen im Browser-Arbeitsspeicher. Notion-Token und Seiten-ID bleiben serverseitig. CORS erlaubt die konfigurierte Browser-Origin. Jede Notion-Anfrage benötigt zusätzlich den Zugangscode.

Direkte To-do-Blöcke erscheinen als Aufgaben, direkte Absätze als Notizen. Das Dashboard kann Aufgaben anlegen und abhaken sowie Notizen anlegen und als Klartext bearbeiten. Der Worker prüft vor Änderungen, ob der betreffende Block direkt zur freigegebenen Seite gehört. Die Übersicht liest bis zu 1.000 direkte Blöcke. Die lokalen Listen bleiben unabhängig von Notion.

## Marktwerte

DAX, MSCI World und Dow Jones verwenden die Indexstände und Berliner Zeitstempel von finanzen.net. Gold API liefert den Goldpreis in USD pro Feinunze mit eigenem Aktualisierungszeitpunkt. Für den EUR-Schätzwert von 20 g Feingold verwendet das Dashboard außerdem den zuletzt veröffentlichten EZB-Referenzkurs von Frankfurter und 31,1034768 g je Feinunze. Die Goldkarten zeigen den Goldzeitpunkt in der Browserzeitzone. Die EUR-Karte nennt zusätzlich das Veröffentlichungsdatum des Wechselkurses. An handelsfreien Tagen kann sich der angezeigte Stand auf den letzten Handelstag beziehen. Ist eine Quelle nicht erreichbar, können die anderen Kurse weiterhin erscheinen.

## Lokal starten und testen

Mit Node.js 24 oder neuer und ohne App-Abhängigkeiten:

```sh
node server.mjs
node --test
```

Das Dashboard ist unter `http://localhost:3000` erreichbar. Der lokale Server verwendet dieselbe API wie der Worker und stellt nur die Frontend-Dateien bereit. Notion ist ohne die drei privaten Umgebungsvariablen deaktiviert. Für die automatisierten API-Tests werden simulierte Quellen verwendet.

Für die Abnahme auf einem iPad die veröffentlichte URL in Safari öffnen. Mit dem eigenen Google-Konto verbinden, einen Termin im Haupt- und Familienkalender abgleichen und eine Woche vor- und zurückblättern. Aufgaben und Einkaufsliste ändern und nach dem Neuladen prüfen. Für Wetter den Standort freigeben. Nach Freigabe und Einrichtung von Notion je einen Testeintrag anlegen, die Aufgabe abhaken, die Notiz bearbeiten und beides nach erneutem Laden in Notion bestätigen.
