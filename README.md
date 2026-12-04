# EXChange – Börsenhandel-Assistent

Browserbasierte App, die beim **Kauf und Verkauf** an der Börse unterstützt: für Aktien (CH/EU/US), ETFs und Fonds, Krypto und Derivate. Sie verarbeitet mehrere Währungen pro Titel und rechnet die Gesamtübersicht in eine Basiswährung (Standard: CHF) um.

Läuft ohne Installation und ohne Server. Alle Daten bleiben lokal im Browser (localStorage).

## Module

| Modul | Funktion |
|---|---|
| **🎓 Übungsdepot** | Börse üben mit virtuellem Startkapital (Standard CHF 10'000), echten Kursen und echten Kosten. Schweizer und US-Aktien, ETFs, Krypto. Auftragsarten Market, Limit, Stop-Loss inkl. Börsenzeiten. Vor jedem Auftrag eine Kostenaufstellung mit Gewinnschwelle und Ampel «lohnt sich / lohnt sich kaum». Dazu Vergleich mit dem Schweizer Aktienmarkt, Kostenübersicht, Lexikon und geführte Einführung |
| **Portfolio** | Käufe und Verkäufe erfassen, Bestand nach der Durchschnittskostenmethode (Gebühren im Einstand), Live-Kurse, Wert in Titel- und Basiswährung, unrealisierter und realisierter G/V, Tagesveränderung, Aufteilung nach Anlageklasse und Währung |
| **Watchlist & Kursalarme** | Titel beobachten, Alarm bei Kurs ≤ Kauflimite oder ≥ Zielkurs (Hinweis in der App und Browser-Benachrichtigung) |
| **Signale** | Technische Analyse auf Basis von etwa einem Jahr Tageskursen: SMA 50/200 (Golden/Death Cross), MACD, RSI 14, Bollinger-Bänder, Momentum. Daraus ein Gesamt-Score (Kaufsignal … Verkaufsignal), Volatilität und ein Stop-Vorschlag, dazu ein Chart |
| **Positionsrechner** | Positionsgrösse nach Risiko pro Trade (1–2 %-Regel), Stop-Loss, Kursziel, Chance-Risiko-Verhältnis, Break-even inkl. Gebühren, Wechselkurs, Multiplikator für Optionen/Optionsscheine, Long/Short |
| **Handelsjournal** | Trades mit Setup, Emotion und Begründung dokumentieren. Auswertung: Trefferquote, Profit-Faktor, Erwartungswert, R-Multiple |
| **Daten** | Sicherung als JSON exportieren/importieren, Transaktionen und Journal als CSV (Excel) exportieren |

## Übungsdepot: Gebühren und Kurse

Die Kosten sind dem öffentlichen Swissquote-Tarif nachgebildet (unverbindlich). In der App lassen sie sich unter **⚙ Gebührentarif** anpassen:

| Kostenart | Standardwert |
|---|---|
| Courtage (je Auftrag, nach Wert) | bis 500: CHF 3 · bis 1'000: 5 · bis 2'000: 10 · bis 10'000: 30 · bis 15'000: 55 · bis 25'000: 80 · bis 50'000: 135 · darüber: 190 |
| Eidg. Stempelabgabe | 0.075 % CH-Titel, 0.15 % ausländische Titel (Krypto befreit) |
| Währungswechsel CHF ↔ USD | 0.95 % pro Richtung |
| US-Verkaufsgebühr (SEC) | 0.003 % |
| Krypto | 1.0 % |

Nicht berücksichtigt: Depotgebühren, Dividenden und Verrechnungssteuer, Feiertage, Geld-/Brief-Spread.

**Schweizer Aktien:** Liefert der Twelve-Data-Plan keine SIX-Kurse, wird der Kurs über die US-Kotierung (z.B. NVS, UBS, NSRGY) in CHF umgerechnet und als «≈ Näherung» markiert. Die Umrechnungsverhältnisse (ADR-Ratio) stehen in `js/sim-data.js` und sollten bei Abweichungen geprüft werden.

**⏪ Zeitreise:** Rechnet nach, was aus den eingetragenen Titeln (Übungsdepot oder Portfolio) geworden wäre, wenn man sie vor 30/90/180/365 Tagen gekauft hätte: mit historischen Schlusskursen, EZB-Wechselkursen und allen Gebühren. Gezeigt werden Tagesverlauf, Vergleich mit dem Schweizer Markt, grösster Zwischenverlust und Währungseffekt. Auf Wunsch wird das Übungsdepot auf diesen Stand zurückdatiert.

**Aufträge:** Limit-, Stop- und ausserbörsliche Market-Aufträge werden bei jeder Kursprüfung kontrolliert. Das geschieht nur, solange die App geöffnet ist.

## Kursquellen

| Daten | Quelle | Key |
|---|---|---|
| Aktien, ETFs | [Twelve Data](https://twelvedata.com) | kostenloser API-Key (800 Abfragen/Tag, 8/Min.) |
| Krypto | [CoinGecko](https://www.coingecko.com) | nicht nötig |
| Wechselkurse | EZB über [Frankfurter](https://www.frankfurter.app) | nicht nötig |
| Derivate | manuelle Eingabe | – |

Den API-Key unter **Einstellungen & Daten** hinterlegen. Liefert eine Quelle keinen Kurs (z.B. weil eine Börse im Gratis-Plan fehlt), kann der Kurs über ✎ manuell gesetzt werden.

**Symbolbeispiele:** `AAPL` (USD), `NESN` + Börse `SIX` (CHF), `SAP` + Börse `XETR` (EUR), `BTC` / `ETH` (Krypto, in beliebiger Währung).

## Nutzung

- Lokal: `index.html` im Browser öffnen
- Online: GitHub Pages. Der Workflow `.github/workflows/deploy.yml` veröffentlicht bei jedem Push auf `main`. Dafür muss im Repo unter *Settings → Pages → Source* «GitHub Actions» gewählt sein.

## Aufbau

```
index.html          Oberfläche (Tabs, Dialoge)
css/styles.css      Dark-Trading-Design
js/store.js         Datenhaltung, Bestandsberechnung
js/api.js           Kurs- und Wechselkursabfragen mit Cache
js/indicators.js    SMA, EMA, RSI, MACD, Bollinger, Volatilität, Signal-Score
js/chart.js         Canvas-Charts ohne externe Bibliothek
js/app.js           UI-Logik
js/sim-data.js      Übungsdepot: Titelkatalog, Gebührentarif, Lexikon, Einführung
js/sim.js           Übungsdepot: Aufträge, Kosten, Depot, Benchmark
```

## Hinweis

EXChange ist ein persönliches Hilfsmittel und **keine Anlageberatung**. Technische Signale beruhen auf vergangenen Kursen und garantieren keine künftige Entwicklung. Kurse können verzögert sein.

---
Urheber: Alessandro Cortese
