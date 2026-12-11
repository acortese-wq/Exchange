# Passfahrt – Motorradmekka Graubünden in 3D

Die schönsten Pässe und Rundtouren rund um Graubünden in 3D abfahren – für Töfffahrer, Cabriofahrer und Landschaftsgeniesser.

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
- **Tourplaner**: Pässe kombinieren, Richtung umkehren, Fahrzeit inkl. Pausen, als Link teilen und in 3D abfahren
- Links: `?strecke=albula`, `?tour=flueela,albula-r`

## Strecken
Graubünden: Julier, Albula, Flüela, Bernina, Maloja, Oberalp, Lukmanier, San Bernardino, Splügen, Ofen, Umbrail, Lenzerheide ·
Nachbarkantone: Gotthard (Tremola), Furka, Grimsel, Susten, Klausen, Nufenen · Liechtenstein: Malbun ·
Rundtouren: Albula–Flüela, Grimsel–Furka–Susten

## Daten
- Strassengeometrie: swissTLM3D, Höhen: swissALTI3D (Profil-Dienst), 3D-Gelände, SWISSIMAGE, swissBUILDINGS3D – © swisstopo
- Satellitenbild ausserhalb der Schweiz: Sentinel-2 cloudless by EOX (Contains modified Copernicus Sentinel data)
- `tools/build_routes.py` erzeugt `data/routes.json` (Routing über das swissTLM3D-Netz, Tunnel/Brücken werden geglättet).
  Neu bauen: `python3 tools/build_routes.py` (alle) oder `python3 tools/build_routes.py julier albula`

## Tests
```
npm test            # Unit-, Daten-, Browser- und Python-Tests
npm run test:unit   # ohne Browser
```
Der Browser-Test braucht Playwright/Chromium; ohne Zugriff auf das CDN `CESIUM_DIR` auf einen lokalen Cesium-Build setzen.

Messwerte sind aus Geodaten berechnet, Sperrzeiten sind Erfahrungswerte – vor der Fahrt aktuelle Passzustände prüfen.
