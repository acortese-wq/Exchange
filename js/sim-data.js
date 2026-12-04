/* EXChange – Stammdaten für das Übungsdepot: Titel, Gebührentarif, Lexikon, Einführung */
(function () {
  'use strict';

  /*
   * Titelkatalog
   *  cat:  CH | US | ETF | CRYPTO
   *  ccy:  Handelswährung
   *  dom:  Domizil für die Stempelabgabe (CH = inländisch, X = ausländisch)
   *  td:   Symbol bei Twelve Data (CH-Titel an der SIX)
   *  adr:  [US-Symbol, Aktien je US-Papier] – Ersatzkurs über die US-Börse, falls SIX-Kurse
   *        im Gratis-Plan fehlen. Beispiel Roche: 8 US-Papiere (RHHBY) = 1 Genussschein → 0.125
   */
  const INSTRUMENTS = [
    // Schweiz (SMI)
    { id: 'NESN', name: 'Nestlé', cat: 'CH', ccy: 'CHF', dom: 'CH', td: 'NESN', adr: ['NSRGY', 1], desc: 'Grösster Nahrungsmittelkonzern der Welt (Nespresso, Maggi, KitKat). Gilt als eher ruhige «Basis-Aktie».' },
    { id: 'NOVN', name: 'Novartis', cat: 'CH', ccy: 'CHF', dom: 'CH', td: 'NOVN', adr: ['NVS', 1], desc: 'Basler Pharmakonzern, Medikamente gegen Krebs, Herz- und Immunkrankheiten.' },
    { id: 'ROG', name: 'Roche (Genussschein)', cat: 'CH', ccy: 'CHF', dom: 'CH', td: 'ROG', adr: ['RHHBY', 0.125], desc: 'Basler Pharma- und Diagnostikkonzern. Einzelner Titel relativ teuer (mehrere hundert Franken).' },
    { id: 'UBSG', name: 'UBS', cat: 'CH', ccy: 'CHF', dom: 'CH', td: 'UBSG', adr: ['UBS', 1], desc: 'Grösste Schweizer Bank, Vermögensverwaltung weltweit. Schwankt stärker als Nestlé oder Novartis.' },
    { id: 'ABBN', name: 'ABB', cat: 'CH', ccy: 'CHF', dom: 'CH', td: 'ABBN', adr: ['ABBNY', 1], desc: 'Technologiekonzern für Elektrifizierung und Automation (Ladestationen, Roboter, Antriebe).' },
    { id: 'ZURN', name: 'Zurich Insurance', cat: 'CH', ccy: 'CHF', dom: 'CH', td: 'ZURN', adr: ['ZURVY', 0.1], desc: 'Weltweit tätige Versicherung. Bekannt für hohe Dividenden.' },
    { id: 'SREN', name: 'Swiss Re', cat: 'CH', ccy: 'CHF', dom: 'CH', td: 'SREN', adr: ['SSREY', 0.25], desc: 'Rückversicherer, versichert die Versicherungen. Abhängig von Naturkatastrophen.' },
    { id: 'SCMN', name: 'Swisscom', cat: 'CH', ccy: 'CHF', dom: 'CH', td: 'SCMN', adr: ['SCMWY', 0.1], desc: 'Grösster Telekom-Anbieter der Schweiz, Mehrheit beim Bund. Stabile Dividende.' },
    { id: 'LOGN', name: 'Logitech', cat: 'CH', ccy: 'CHF', dom: 'CH', td: 'LOGN', adr: ['LOGI', 1], desc: 'Computerzubehör (Mäuse, Tastaturen, Webcams). Auch an der Nasdaq kotiert.' },
    { id: 'ALC', name: 'Alcon', cat: 'CH', ccy: 'CHF', dom: 'CH', td: 'ALC', adr: ['ALC', 1], desc: 'Augenheilkunde (Kontaktlinsen, Augenchirurgie), Abspaltung von Novartis.' },
    // USA
    { id: 'AAPL', name: 'Apple', cat: 'US', ccy: 'USD', dom: 'X', td: 'AAPL', desc: 'iPhone, Mac, Apps und Services. Wertvollste Firmen der Welt.' },
    { id: 'MSFT', name: 'Microsoft', cat: 'US', ccy: 'USD', dom: 'X', td: 'MSFT', desc: 'Windows, Office, Cloud (Azure) und künstliche Intelligenz.' },
    { id: 'NVDA', name: 'Nvidia', cat: 'US', ccy: 'USD', dom: 'X', td: 'NVDA', desc: 'Grafik- und KI-Chips. Stark gewachsen, schwankt aber sehr stark.' },
    { id: 'AMZN', name: 'Amazon', cat: 'US', ccy: 'USD', dom: 'X', td: 'AMZN', desc: 'Online-Handel und Cloud-Dienste (AWS).' },
    { id: 'GOOGL', name: 'Alphabet (Google)', cat: 'US', ccy: 'USD', dom: 'X', td: 'GOOGL', desc: 'Google-Suche, YouTube, Android, Werbung.' },
    { id: 'META', name: 'Meta (Facebook)', cat: 'US', ccy: 'USD', dom: 'X', td: 'META', desc: 'Facebook, Instagram, WhatsApp.' },
    { id: 'TSLA', name: 'Tesla', cat: 'US', ccy: 'USD', dom: 'X', td: 'TSLA', desc: 'Elektroautos und Batterien. Sehr schwankungsanfällig.' },
    { id: 'KO', name: 'Coca-Cola', cat: 'US', ccy: 'USD', dom: 'X', td: 'KO', desc: 'Getränkekonzern, zahlt seit Jahrzehnten steigende Dividenden.' },
    { id: 'JNJ', name: 'Johnson & Johnson', cat: 'US', ccy: 'USD', dom: 'X', td: 'JNJ', desc: 'Pharma und Medizintechnik, gilt als defensiv.' },
    // ETFs
    { id: 'VT', name: 'Vanguard Total World ETF', cat: 'ETF', ccy: 'USD', dom: 'X', td: 'VT', desc: 'Ein Kauf, rund 9000 Firmen weltweit. Der klassische «Alles-drin»-ETF für Einsteiger.' },
    { id: 'VOO', name: 'Vanguard S&P 500 ETF', cat: 'ETF', ccy: 'USD', dom: 'X', td: 'VOO', desc: 'Die 500 grössten US-Firmen in einem Papier.' },
    { id: 'QQQ', name: 'Invesco Nasdaq 100 ETF', cat: 'ETF', ccy: 'USD', dom: 'X', td: 'QQQ', desc: 'Die 100 grössten Technologie- und Wachstumsfirmen der Nasdaq.' },
    { id: 'EWL', name: 'iShares MSCI Switzerland ETF', cat: 'ETF', ccy: 'USD', dom: 'X', td: 'EWL', desc: 'Schweizer Aktienmarkt (Nestlé, Novartis, Roche …) in einem Papier, gehandelt in New York.' },
    { id: 'VGK', name: 'Vanguard FTSE Europe ETF', cat: 'ETF', ccy: 'USD', dom: 'X', td: 'VGK', desc: 'Rund 1200 europäische Firmen.' },
    // Krypto
    { id: 'BTC', name: 'Bitcoin', cat: 'CRYPTO', ccy: 'CHF', dom: '-', desc: 'Älteste und grösste Kryptowährung. Kann innert Tagen 10–20 % schwanken.' },
    { id: 'ETH', name: 'Ethereum', cat: 'CRYPTO', ccy: 'CHF', dom: '-', desc: 'Zweitgrösste Kryptowährung, Plattform für Smart Contracts.' },
    { id: 'SOL', name: 'Solana', cat: 'CRYPTO', ccy: 'CHF', dom: '-', desc: 'Schnelle Blockchain-Plattform. Sehr spekulativ.' },
    { id: 'XRP', name: 'XRP', cat: 'CRYPTO', ccy: 'CHF', dom: '-', desc: 'Kryptowährung für internationale Zahlungen. Sehr spekulativ.' },
    { id: 'ADA', name: 'Cardano', cat: 'CRYPTO', ccy: 'CHF', dom: '-', desc: 'Blockchain-Plattform. Sehr spekulativ.' }
  ];

  const CATEGORIES = { CH: '🇨🇭 Schweiz', US: '🇺🇸 USA', ETF: '🧺 ETFs', CRYPTO: '₿ Krypto' };

  /* Gebührentarif nach Swissquote-Vorbild (unverbindlich, in der App anpassbar) */
  const DEFAULT_TARIFF = {
    tiers: [[500, 3], [1000, 5], [2000, 10], [10000, 30], [15000, 55], [25000, 80], [50000, 135], [null, 190]],
    stampCH: 0.075,       // Eidg. Umsatzabgabe inländische Titel
    stampForeign: 0.15,   // Eidg. Umsatzabgabe ausländische Titel
    exchCH: 0,            // zusätzliche SIX-Börsengebühr (bei Bedarf eintragen)
    secSell: 0.003,       // US-Verkaufsgebühr (SEC-Fee), sehr klein
    fxPct: 0.95,          // Aufschlag beim Währungswechsel CHF ↔ USD/EUR
    cryptoPct: 1.0        // Krypto-Gebühr in % des Betrags
  };

  /* Lexikon für Einsteiger */
  const GLOSSARY = {
    'Aktie': ['Ein kleiner Anteil an einer Firma. Wenn es der Firma gut geht, steigt meist der Wert der Aktie, und oft erhältst du einen Teil des Gewinns als Dividende.', 'Mit einer Nestlé-Aktie gehört dir ein winziges Stück von Nestlé.'],
    'ETF': ['«Exchange Traded Fund»: ein Korb mit vielen Aktien, den du wie eine einzelne Aktie kaufst. Breit gestreut und günstig, darum ideal für Einsteiger.', 'Mit einem Kauf des Vanguard Total World ETF besitzt du Anteile an rund 9000 Firmen weltweit.'],
    'Krypto': ['Digitale Währungen wie Bitcoin. Sie werden rund um die Uhr gehandelt, ohne Bank oder Staat dahinter, und schwanken sehr stark.', 'Bitcoin kann an einem Tag 10 % steigen oder fallen.'],
    'Kurs': ['Der aktuelle Preis eines Wertpapiers an der Börse. Er entsteht aus Angebot und Nachfrage und ändert sich laufend.', ''],
    'Courtage': ['Die Gebühr, die deine Bank oder dein Online-Broker für jeden Kauf und Verkauf verlangt. Bei Swissquote ist sie gestaffelt: Kleine Aufträge kosten wenig Franken, sind aber prozentual teuer.', 'Ein Kauf für CHF 400 kostet z.B. CHF 3 Courtage, also 0.75 %. Ein Kauf für CHF 5000 kostet CHF 30, nur 0.6 %.'],
    'Stempelabgabe': ['Eine Steuer des Bundes (Umsatzabgabe) auf jeden Kauf und Verkauf von Wertschriften über eine Schweizer Bank: 0.075 % bei Schweizer Titeln, 0.15 % bei ausländischen Titeln. Krypto ist davon ausgenommen.', 'Kauf von Apple-Aktien für CHF 2000: 0.15 % = CHF 3.00 Stempel.'],
    'Börsengebühr': ['Kleine Zusatzgebühren der Börse oder Behörde, z.B. die US-«SEC-Fee» beim Verkauf von US-Aktien. Meist nur wenige Rappen.', ''],
    'Währungswechsel': ['Kaufst du eine US-Aktie, wechselt die Bank deine Franken in Dollar und beim Verkauf wieder zurück. Dabei verrechnet sie einen Aufschlag auf den Wechselkurs (bei Swissquote rund 0.95 %). Das ist oft die grösste versteckte Gebühr!', 'Kauf für CHF 2000 in USD: rund CHF 19 Wechselkosten beim Kauf und nochmals rund CHF 19 beim Verkauf.'],
    'Market-Auftrag': ['«Bestens» (Verkauf) oder «Billigst» (Kauf): Du kaufst oder verkaufst sofort zum aktuellen Kurs. Einfach, aber du weisst nicht ganz genau, zu welchem Preis.', 'Ist die Börse geschlossen, wird der Auftrag erst bei Börsenöffnung ausgeführt.'],
    'Limit-Auftrag': ['Du legst einen Höchstpreis (Kauf) bzw. Mindestpreis (Verkauf) fest. Der Auftrag wird nur ausgeführt, wenn der Kurs diese Grenze erreicht.', 'Nestlé steht bei 80. Du setzt ein Kauflimit bei 78. Gekauft wird erst, wenn der Kurs auf 78 oder tiefer fällt.'],
    'Stop-Loss': ['Ein Sicherheitsnetz: Fällt der Kurs unter die Grenze, wird automatisch verkauft. So begrenzt du Verluste, ohne ständig auf den Bildschirm schauen zu müssen.', 'Gekauft bei 100, Stop-Loss bei 90: Fällt der Kurs auf 90, wird verkauft. Der Verlust bleibt bei etwa 10 %.'],
    'Einstandspreis': ['Was dich deine Titel insgesamt gekostet haben, inklusive aller Gebühren. Erst wenn du mehr als den Einstand zurückbekommst, hast du wirklich Gewinn gemacht.', ''],
    'Netto-Erlös': ['Der Betrag, den du nach Abzug aller Verkaufskosten (Courtage, Stempel, Währungswechsel) tatsächlich auf dein Konto bekommst, wenn du jetzt verkaufst.', ''],
    'Break-even': ['Die Gewinnschwelle: Um so viel muss der Kurs steigen, damit du nach Kauf- UND Verkaufsgebühren bei null bist. Erst darüber verdienst du Geld.', 'Break-even +1.8 % heisst: Der Kurs muss um 1.8 % steigen, bis du nichts mehr verlierst.'],
    'Rendite': ['Der Gewinn oder Verlust in Prozent deines eingesetzten Geldes.', 'CHF 10\'000 eingesetzt, jetzt CHF 10\'500 wert: Rendite +5 %.'],
    'Diversifikation': ['Verteilen des Geldes auf viele verschiedene Titel, Branchen und Länder. Läuft ein Titel schlecht, fällt das weniger ins Gewicht.', 'Lieber 10 Titel zu je 10 % als 1 Titel zu 100 %.'],
    'Klumpenrisiko': ['Zu viel Geld in einem einzigen Titel oder einer Branche. Geht es diesem Titel schlecht, leidet das ganze Depot.', 'Faustregel: Kein Einzeltitel über 20–25 % des Depots.'],
    'Volatilität': ['Mass für die Schwankung eines Kurses. Hohe Volatilität heisst: grosse Chancen, aber auch grosse Verluste möglich.', 'Nestlé: tiefe Volatilität. Tesla oder Bitcoin: sehr hohe Volatilität.'],
    'Dividende': ['Ein Teil des Firmengewinns, den die Firma einmal pro Jahr an die Aktionäre auszahlt. In der Schweiz werden 35 % Verrechnungssteuer abgezogen, die du mit der Steuererklärung zurückforderst.', 'In dieser Simulation werden Dividenden nicht berücksichtigt.'],
    'SMI': ['Swiss Market Index: die 20 grössten und meistgehandelten Firmen der Schweizer Börse, z.B. Nestlé, Novartis, Roche, UBS und ABB.', ''],
    'Index': ['Eine Messgrösse für einen ganzen Markt, z.B. SMI (Schweiz), S&P 500 (USA) oder MSCI World (Welt). Kaufen kann man einen Index nicht direkt, aber über einen ETF.', ''],
    'Benchmark': ['Ein Vergleichsmassstab. Hier vergleichen wir dein Depot mit dem Schweizer Aktienmarkt (MSCI Switzerland). Bist du besser als einfach «den Markt kaufen und liegen lassen»?', 'Viele Profis schaffen es langfristig nicht, ihren Benchmark zu schlagen. Darum sind ETFs so beliebt.'],
    'Depot': ['Dein «Wertschriften-Konto» bei der Bank, in dem deine Aktien, ETFs usw. aufbewahrt werden. Daneben gibt es das Geldkonto (Cash).', ''],
    'Cash': ['Das Geld auf deinem Konto, das (noch) nicht investiert ist. Reserviert ist der Teil, der für offene Kaufaufträge zurückgehalten wird.', ''],
    'Börsenzeiten': ['SIX Swiss Exchange: Mo–Fr 09:00–17:30. US-Börsen: Mo–Fr 15:30–22:00 Schweizer Zeit. Krypto: rund um die Uhr, 7 Tage.', ''],
    'Näherungskurs': ['Viele Schweizer Firmen werden auch in New York gehandelt. Fehlt der SIX-Kurs, rechnet die App den US-Kurs in Franken um. Das ergibt einen guten Näherungswert (≈), kann aber leicht vom SIX-Kurs abweichen.', ''],
    'Unrealisiert / Realisiert': ['Unrealisiert: Gewinn oder Verlust auf dem Papier, solange du den Titel noch hast. Realisiert: Gewinn oder Verlust, nachdem du verkauft hast.', ''],
    'Spread': ['Die Differenz zwischen Kauf- und Verkaufspreis an der Börse (Brief/Geld). Bei grossen Titeln winzig, bei kleinen Titeln oder Krypto spürbar.', '']
  };

  const TOUR = [
    { sel: null, title: 'Willkommen im Übungsdepot! 🎓', text: 'Hier übst du Börsenhandel mit virtuellem Geld, aber mit echten Kursen und echten Gebühren. In 6 kurzen Schritten zeige ich dir, wie es geht.' },
    { sel: '#simKpis', title: 'Dein Kontostand', text: 'Oben siehst du jederzeit: Wie viel dein Depot wert ist, wie viel Geld (Cash) noch frei ist, ob du im Plus oder Minus bist und wie viel dich Gebühren bisher gekostet haben.' },
    { sel: '#simMarket', title: '1. Titel auswählen', text: 'Wähle eine Kategorie (Schweiz, USA, ETFs, Krypto) und klicke auf einen Titel. Unter jedem Namen steht kurz, was die Firma macht. Für den Anfang sind ETFs eine gute Wahl.' },
    { sel: '#simTicket', title: '2. Auftrag erfassen', text: 'Wähle Kaufen oder Verkaufen, die Auftragsart und wie viel. Du kannst einen Betrag in Franken eingeben, die App rechnet die Stückzahl aus.' },
    { sel: '#simTicket', title: 'Lohnt sich das?', text: 'Vor jedem Auftrag zeigt die App alle Kosten, die Gewinnschwelle (Break-even) und eine Ampel: Grün heisst Kosten im Rahmen, Rot heisst Auftrag zu klein oder zu teuer.' },
    { sel: '#simDepot', title: 'Dein Depot', text: 'Hier siehst du deine Titel. «Netto bei Verkauf» zeigt, was du nach allen Verkaufskosten wirklich bekämst. Offene Limit- und Stop-Aufträge stehen darunter.' },
    { sel: '#btnLexikon', title: 'Lexikon & Hilfe', text: 'Unbekannter Begriff? Unterstrichene Wörter antippen oder das Lexikon öffnen. Die Einführung kannst du jederzeit wieder starten. Viel Erfolg! 🚀' }
  ];

  window.SimData = { INSTRUMENTS, CATEGORIES, DEFAULT_TARIFF, GLOSSARY, TOUR };
})();
