# Berlin offline essen

Web-App fürs Handy: Karte, Lokale, Routen zu Fuss und mit dem Velo, Parkplätze, Favoriten, Notizen und Food-Touren. Nach dem ersten Laden braucht sie kein Internet, kein Konto und keinen API-Schlüssel.

## Gratis veröffentlichen (am Laptop)

1. Auf github.com ein neues, öffentliches Repo anlegen, zum Beispiel `berlin-essen`. Der Hauptzweig muss `main` heissen.
2. Im Repo unter **Settings > Pages** bei **Source** den Punkt **GitHub Actions** wählen.
3. Den Inhalt dieses Ordners hochladen (Add file > Upload files, alles hineinziehen) und mit „Commit changes“ speichern.
4. Prüfen, ob `.github/workflows/deploy.yml` dabei ist. Der Ordner beginnt mit einem Punkt und ist am Mac und unter Linux versteckt. Fehlt er: Add file > Create new file, als Namen `.github/workflows/deploy.yml` eintippen und den Inhalt der Datei einfügen.
5. Unter **Actions** warten, bis der Lauf grün ist. Die Adresse steht dann im Lauf und unter Settings > Pages.

Der Lauf holt die Berlin-Daten bei Geofabrik und wiederholt das jeden Montag. Klappt der Datenschritt nicht, lädt die App die Stadtteile direkt bei öffentlichen OpenStreetMap-Servern (Overpass). Die sind manchmal überlastet.

## Aufs Handy

1. Adresse in Chrome öffnen, Menü > „Zum Startbildschirm hinzufügen“.
2. In der App unter **Offline** die Stadtteile im WLAN laden.
3. Flugmodus einschalten, App ganz schliessen, neu öffnen. Karte, Suche und Route müssen gehen.

## Was die App nicht weiss

- Bewertungen, Fotos, Speisekarten und Essenspreise gibt es in OpenStreetMap nicht. Die Suche nach Gerichten geht deshalb über die Küche.
- Öffnungszeiten, Parkgebühren und Einfahrtshöhen sind lückenhaft und können veraltet sein.
- Autonavigation ist noch nicht drin.

## Anpassen

Stadtteile stehen oben in `osm.js` bei `AREAS`. Liegt ein neuer Ausschnitt ausserhalb, auch die Zahlen bei `osmium extract` in `deploy.yml` vergrössern. Nach Änderungen an der App in `sw.js` die `VERSION` erhöhen, sonst zeigt das Handy die alte Fassung.
