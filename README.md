# Passfahrt – Motorradmekka Graubünden in 3D

Kurvige Routen in Graubünden planen und in 3D abfahren – für Töfffahrer, Cabriofahrer und Landschaftsgeniesser.

**Urheber: Alessandro Cortese**

Live: https://acortese-wq.github.io/Exchange/

## Funktionen
- **Übersicht «Motorradmekka»**: alle Strecken auf der 3D-Karte, farbig nach Charakter, mit Kehrenzahl und Passhöhe
- **Messwerte + Einschätzung** je Strecke: Kurven pro km, Spitzkehren, Höhenmeter, max. Steigung, Fahrzeit (Töff/Cabrio)
  und Badges 🏍 Kurvenparadies · 🚗 Cabrio-Genuss · 🏞 Panorama
- **3D-Fahrt** mit Cockpit-, Verfolger-, Drohnen- und freier Kamera, Töff mit Schräglage oder Cabrio, Zeitraffer bis 30×
- **Selbst fahren** (↑/W Gas, ↓/S Bremse) mit Kurvenwarnung und Bewertung am Ziel
- **Kehren-Zähler & Kurvenwarnung** («Kehre 5/18 rechts in 120 m – empfohlen 25 km/h»)
- **Pass-Steckbriefe**: Passhöhe, typische Wintersperre, Hinweise
- **Routenplaner auf allen Strassen Graubündens** (+ Pässe der Nachbarkantone und Liechtenstein):
  Start/Ziel per Kartenklick, Ortssuche oder GPS, Zwischenziele, «Über einen Pass» – Verbindungsstrecken werden berechnet
- **Fahrstile** Schnellste · Kurvig · Extra kurvig (meidet Autobahnen, bevorzugt kurvige Strassen)
- **Rundtour-Generator** nach Distanz oder Fahrzeit, mehrere Varianten
- **GPX-Export** (Track + Route) für Garmin, TomTom, Kurviger, Calimoto u. a.
- **Live-Navigation** mit GPS: Kurven- und Kehrenwarnung, Sprachansage, Vibration, Neuberechnung abseits der Route
- **Gespeichert**: eigene Touren im Browser, teilbar per Link
- Bedienung nach iOS-Muster: Tab-Leiste (Entdecken · Planen · Gespeichert), grosse Titel, Bottom-Sheet auf dem Handy
- Ruckelfreie 3D-Fahrt: geglättete Fahrlinie (Catmull-Rom-Spline), gedämpfte Kamera und Schräglage
- Links: `?strecke=albula`, `?p=curvy~9.53212,46.84901~9.83800,46.49800`

## Strecken
Graubünden: Julier, Albula, Flüela, Bernina, Maloja, Oberalp, Lukmanier, San Bernardino, Splügen, Ofen, Umbrail, Lenzerheide ·
Nachbarkantone: Gotthard (Tremola), Furka, Grimsel, Susten, Klausen, Nufenen · Liechtenstein: Malbun ·
Rundtouren: Albula–Flüela, Grimsel–Furka–Susten

## Daten
- Strassengeometrie: swissTLM3D, Höhen: swissALTI3D (Profil-Dienst), 3D-Gelände, SWISSIMAGE, swissBUILDINGS3D – © swisstopo
- Satellitenbild ausserhalb der Schweiz: Sentinel-2 cloudless by EOX (Contains modified Copernicus Sentinel data)
- `tools/build_network.py` erzeugt `data/network.json` (Routing-Graph aller asphaltierten, öffentlichen Strassen; benötigt `pip install shapely`)
- `tools/build_routes.py` erzeugt `data/routes.json` (Routing über das swissTLM3D-Netz, Tunnel/Brücken werden geglättet).
  Neu bauen: `python3 tools/build_routes.py` (alle) oder `python3 tools/build_routes.py julier albula`

## Tests
```
npm test            # Unit-, Daten-, Browser- und Python-Tests
npm run test:unit   # ohne Browser
```
Der Browser-Test braucht Playwright/Chromium; ohne Zugriff auf das CDN `CESIUM_DIR` auf einen lokalen Cesium-Build setzen.

Messwerte sind aus Geodaten berechnet, Sperrzeiten sind Erfahrungswerte – vor der Fahrt aktuelle Passzustände prüfen.

## Neu: Tempolimits, Pässe sammeln, Kamera, Partner

- **Tempolimits**: innerorts 50, ausserorts 80 km/h (Bauzonen ARE → `data/zones.json`, `js/zones.js`). Fahrzeiten, Auto-Fahrt und Selbst-fahren-Limiter halten das Limit immer ein; Tempo-Schild und Ortstafel im HUD, Warnung im GPS-Modus.
- **Pässe sammeln**: Rundtour-Option, die in der verfügbaren Zeit möglichst viele Passhöhen verbindet (auch Klausen, Susten, Nufenen, Lukmanier, Oberalp).
- **Kamera-Rig** nach dem Prinzip von railjourneys.app: Zielpunkt + Kugelkoordinaten werden exponentiell geglättet (statt Augenposition), max. 40°/s Schwenk, mind. 6 m über Gelände.
- **Realistische Fahrzeuge**: `models/moto.glb` und `models/cabrio.glb` (CC0/CC BY) ablegen – siehe `models/README.md`.
- **Partnerlinks** (Booking.com, GetYourGuide, Vermietung, Ausrüstung, bezahlte Bikerhotel-Einträge): IDs in `js/partners.js` eintragen.

## Neu: Pässe verbinden – auch über Italien und Österreich

- **Planen → 🔗 Pässe**: Pässe antippen; die App wählt die beste Reihenfolge (bis 8 Pässe exakt) und berechnet alle Verbindungsstrecken, auf Wunsch als Rundtour zurück zum Start. Doppelt befahrene Strassen werden gemieden (Faktor 4: nur wenn die Alternative nicht unverhältnismässig länger ist).
- **Strassennetz Ausland** (Comersee-Nord, Veltlin, Livigno, Bormio, Vinschgau, Vorarlberg, Paznaun): `tools/fetch_overture.py` lädt aus Overture Maps (ODbL, © OpenStreetMap-Mitwirkende) nur die nötigen Parquet-Blöcke; `build_network.py` verbindet sie an den Grenzübergängen mit swissTLM3D. Netz: 13'244 km.
- **15 zusätzliche Pässe**: Stilfserjoch, Gavia, Mortirolo, Forcola di Livigno, Eira, Foscagno, Tonale, Aprica, Reschen, Silvretta, Arlberg, Flexen, Hochtannberg, Furkajoch, Faschinajoch.
- Ortssuche findet auch Orte im Ausland (Chiavenna, Bormio, Livigno …).

## Neu: Fahrverbote aus OpenStreetMap abgeglichen

swissTLM3D führt viele Wald-, Alp- und Flurstrassen als 3- bzw. 4-m-Strasse ohne Beschränkung (z. B. Pradamalerstrasse Felsberg–Tamins), obwohl dort ein allgemeines Fahrverbot gilt. `tools/fetch_access.py` lädt die OSM-Abschnitte im Netzgebiet aus Overture Maps; `build_network.py` (über `tools/access_bans.py`) lässt Nebenstrassen weg, die überwiegend auf OSM-Wegen (track, Fuss-/Rad-/Reitweg) oder Abschnitten mit Fahrverbot für Motorfahrzeuge liegen – auch «Zubringer gestattet». Haupt-, Verbindungs- und Passstrassen werden nie entfernt. Ergebnis: rund 1300 km gesperrte Strassen weniger, Netz 17 600 km.

## Neu: Rundtouren von überall

- Start irgendwo setzen (Ort, Adresse, Standort oder Karte) – auch in Deutschland, Italien, Frankreich, Österreich …: Liegt der Start ausserhalb des eingebauten Netzes, lädt die App die Strassen im Umkreis von ca. 60 km live aus **OpenStreetMap** (`js/osmnet.js`, Overpass mit Ausweich-Servern, 14 Tage zwischengespeichert).
- Nur Strassen für Töffs: Autobahn bis Nebenstrasse, ohne Quartierstrassen, Feldwege und Fahrverbote (motorcycle/motor_vehicle/access = no). Schotter wird nur genommen, wenn es nicht anders geht.
- Wie ein Töfffahrer: Standard ist eine Runde nach **Fahrzeit (3 Std.)**, Autobahn wird gemieden, keine Strasse doppelt, und unter den zeitlich passenden Varianten steht die **kurvigste** vorne. «Pässe-Jagd» nutzt die Passhöhen aus OpenStreetMap.
- Höhenprofil und 3D-Gelände ausserhalb der Schweiz: **Terrain Tiles** (AWS Open Data, `js/world-terrain.js`).
- Ortssuche weltweit über Photon (komoot, OpenStreetMap).
- **☕ Pausenstopp weltweit**: Restaurants, Cafés, Biergärten, Glace und Berghütten rund um den Start aus OpenStreetMap (nur wenn der Pausenstopp eingeschaltet ist).
- **Tempolimits aus OpenStreetMap** (maxspeed, auch «DE:rural», «IT:urban» usw. nach Landesregel) – für Fahrzeit und Routing.
- **🪨 Schotter: meiden / nur Asphalt / erlaubt** (Adventure-Töff) – gilt auch im eingebauten Netz.
- **📥 Offline-Gebiete**: Nach einer Planung ausserhalb des eingebauten Netzes bietet die App an, das Gebiet (± 60 km) zu behalten: Strassen und Pausenorte ohne Ablaufdatum, Gelände bis Zoom 11 und Satellitenbild bis Zoom 12 (ca. 30 MB). Verwaltung unter «Gespeichert»; der Service Worker liefert die Kacheln ohne Netz aus.
- **🕔 Zurück um …**: Uhrzeit wählen statt Dauer – die Fahrzeit (inkl. Pause) wird ab jetzt berechnet.

## Neu: Routenplaner, San Bernardino–Lukmanier, Handy-Bedienung

- **🧭 Route** (früher «A → B») funktioniert wie ein normaler Routenplaner: Ort oder Adresse suchen (swisstopo-Suche), Zwischenziele, **Schnellste / Kurvig / Extra kurvig** direkt sichtbar, **⇅ Tauschen**, **Wegbeschreibung** mit Strassennamen und Abbiegehinweisen (antippen → Kamera fliegt hin), dazu Navi und GPX.
- **San Bernardino – Lukmanier-Runde ab Chur** (266 km): Via Mala, alte Passstrasse über den San Bernardino (nicht durch den Tunnel), Misox, Bellinzona, Bleniotal, Lukmanier, Rheinschlucht.
- **Handy**: Bottom-Sheet ziehen (klein/halb/gross), feste Aktionsleiste (3D-Fahrt/Navi), Zurück-Geste schliesst Detail und Fahrt, aufgeräumte Übersichtskarte, Navi-Anzeige gestapelt; als App auf den Home-Bildschirm installierbar (Manifest + Service Worker, Offline-Cache).
- **🔇 Lärm-Fahrverbote meiden** (Tirol, z. B. Hahntennjoch – Töffs über 95 dB Standgeräusch).

## Neu: Klassiker-Touren und Auslandpässe in 3D

`data/tours.json` (gebaut mit `node tools/build_tours.js`) enthält 27 weitere Strecken mit Kehren-Zähler, Höhenprofil, Einschätzung und 3D-Fahrt:

- **13 Klassiker-Rundtouren**: Dreiländer-Runde (Ofen · Umbrail · Stelvio · Reschen), Livigno-Runde, Gavia–Mortirolo, Splügen–Maloja–Julier, Gotthard-Runde (Oberalp · Lukmanier · Gotthard), Furka–Nufenen–Gotthard, Klausen–Oberalp, Silvretta–Flüela, Arlberg–Silvretta, Vorarlberger Jöcher, Albula–Julier, Bernina–Veltlin–Maloja, Landwasser–Prättigau.
- **14 Auslandpässe**: Stilfserjoch, Gavia, Mortirolo, Forcola, Eira & Foscagno, Tonale, Aprica, Reschen, Silvretta, Arlberg, Flexen, Hochtannberg, Furkajoch, Faschinajoch.
- Höhen direkt aus dem swisstopo-Gelände (quantized-mesh, `tools/terrain.py`) – dasselbe Gelände wie in der 3D-Ansicht, auch im Ausland (Abweichung zum Profildienst: Median 5 cm).
- Neues Badge **🛣 Zubringer** für Strecken, die eher Verbindung als Erlebnis sind.
