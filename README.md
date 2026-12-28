# Berlin offline essen

Web-App fürs Handy: Karte mit Tag- und Nachtansicht, Lokale, Aktivitäten, Läden, Routen zu Fuss, mit dem Velo und dem Auto, Parkplätze, Tagebuch, Sammelkarten und Live-Daten. Nach dem ersten Laden braucht sie kein Internet, kein Konto und keinen API-Schlüssel.

## Gratis veröffentlichen (am Laptop)

1. Auf github.com ein neues, öffentliches Repo anlegen, zum Beispiel `berlin-essen`. Der Hauptzweig muss `main` heissen.
2. Im Repo unter **Settings > Pages** bei **Source** den Punkt **GitHub Actions** wählen.
3. Den Inhalt dieses Ordners hochladen (Add file > Upload files, alles hineinziehen) und mit „Commit changes“ speichern.
4. Prüfen, ob `.github/workflows/deploy.yml` dabei ist. Der Ordner beginnt mit einem Punkt und ist am Mac und unter Linux versteckt. Fehlt er: Add file > Create new file, als Namen `.github/workflows/deploy.yml` eintippen und den Inhalt der Datei einfügen.
5. Unter **Actions** warten, bis der Lauf grün ist. Die Adresse steht dann im Lauf und unter Settings > Pages.

Der Lauf holt die Berlin-Daten bei Geofabrik und wiederholt das jede Nacht. Klappt der Datenschritt nicht, bleibt die bisherige Fassung online.

## Aufs Handy

1. Adresse in Chrome öffnen, Menü > „Zum Startbildschirm hinzufügen“.
2. In der App unter **Offline** die Stadtteile im WLAN laden.
3. Flugmodus einschalten, App ganz schliessen, neu öffnen. Karte, Suche und Route müssen gehen.

## Datenschutz

Der Standort wird nur auf dem Handy benutzt und nie gesendet. Eine Sicherheitsregel in `index.html` (Content-Security-Policy) lässt nur Verbindungen zur eigenen Adresse, zu den Live-Diensten unten und zu Open Food Facts zu. Dorthin geht nur die Nummer eines Strichcodes, wenn man einen fotografiert. Aus Fotos werden Kameradaten wie GPS entfernt.

## Live-Daten

Wetter von Open-Meteo, Warnungen und Regenradar vom Deutschen Wetterdienst, Bus und Bahn vom VBB über transport.rest, Autobahnmeldungen der Autobahn GmbH. Alle ohne Schlüssel. Ältere Daten sind als „nicht live“ markiert oder ausgeblendet. Die freie Berliner Verkehrsdatei (api.viz.berlin.de) steht seit Juli 2025 still und wird deshalb nicht benutzt.

## Food-Tagebuch

Einträge mit mehreren Fotos, Lokal, Gericht, Preis, Datum, vier Teilbewertungen und Erinnerung. Dazu eine Food-Karte mit den eigenen Fotos und Sammelkarten aus Gerichten. Gerichte erkennt die App nicht im Bild, sie schlägt sie nach der Küche des Lokals vor. Die Sicherung ist eine Datei, auf Wunsch mit AES-256 verschlüsselt. Eine automatische Cloud gibt es nicht.

## Dosen-Sammlung

Foto machen, Umriss anpassen, Angaben prüfen, speichern. Karten lassen sich als PNG teilen. Es geht ums Sammeln von Verpackungsdesigns.

## Was die App nicht weiss

- Bewertungen, Fotos, Speisekarten und die meisten Preise gibt es in OpenStreetMap nicht. Die Suche nach Gerichten geht deshalb über die Küche.
- Öffnungszeiten, Parkgebühren und Einfahrtshöhen sind lückenhaft und können veraltet sein.
- Die Autonavigation rechnet offline mit Einbahnstrassen, Abbiegeverboten und Tempolimits aus OpenStreetMap. Verbote über mehrere Strassenstücke, zeitabhängige Regeln, Staus und neue Sperrungen kennt sie nicht.

## Anpassen

Stadtteile stehen oben in `osm.js` bei `AREAS`. Liegt ein neuer Ausschnitt ausserhalb, auch die Zahlen bei `osmium extract` in `deploy.yml` vergrössern. Nach Änderungen an der App in `sw.js` die `VERSION` erhöhen, sonst zeigt das Handy die alte Fassung.

`drinks.json` enthält Dosen mit Strichcode aus Open Food Facts (ODbL). Neu erzeugen: `node tools/build-drinks.mjs`.

Tipps mit geprüften Preisen stehen in `tools/tips.json`, jeder mit Stand und Quelle. Preise mit „ca.“ in der App sind Richtwerte nach Küche.
