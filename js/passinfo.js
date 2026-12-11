/* Passfahrt – Pass-Steckbriefe (typische Werte, ohne Gewähr; aktuelle Lage: www.alpen-paesse.ch / TCS / Kanton) */
window.PFInfo = {
  regions: {
    GR: "Graubünden",
    CH: "Nachbarkantone",
    FL: "Liechtenstein",
    IT: "Italien",
    AT: "Österreich",
    TOUR: "Rundtour",
  },
  passes: {
    julier: { region: "GR", pass: "Julierpass", height: 2284, winter: "ganzjährig offen", notes: ["Gut ausgebaute Hauptstrasse, viel Verkehr an Wochenenden", "Stausee Marmorera und Römersäulen auf der Passhöhe"] },
    albula: { region: "GR", pass: "Albulapass", height: 2312, winter: "Wintersperre ca. Nov – Mai", notes: ["Schmal und kurvig, Anhänger und Cars ungeeignet", "Hospiz auf der Passhöhe, Bahnviadukte bei Bergün"] },
    flueela: { region: "GR", pass: "Flüelapass", height: 2383, winter: "im Winter meist offen, kurzfristige Sperren bei Lawinengefahr", notes: ["Schottensee und Hospiz auf der Passhöhe", "Ostseite mit langen, schnellen Bögen"] },
    bernina: { region: "GR", pass: "Berninapass", height: 2328, winter: "ganzjährig offen", notes: ["Lago Bianco und Blick zum Piz Palü", "Südrampe mit Kehrenfolge Richtung Puschlav"] },
    maloja: { region: "GR", pass: "Malojapass", height: 1815, winter: "ganzjährig offen", notes: ["Berühmte Kehrenfolge ins Bergell (Achtung Cars)", "Seenplatte Silser- und Silvaplanersee"] },
    oberalp: { region: "GR", pass: "Oberalppass", height: 2044, winter: "Wintersperre ca. Nov – Mai (Bahnverlad Sedrun–Andermatt)", notes: ["Leuchtturm am Rheinquell auf der Passhöhe", "Kehren auf der Urner Seite"] },
    lukmanier: { region: "GR", pass: "Lukmanierpass", height: 1915, winter: "meist ganzjährig offen", notes: ["Medelserschlucht mit Galerien", "Stausee Sontga Maria, flach und weit"] },
    sanbernardino: { region: "GR", pass: "San-Bernardino-Pass", height: 2065, winter: "Wintersperre ca. Nov – Mai (Tunnel ganzjährig)", notes: ["Alte Passstrasse neben der A13 – wenig Verkehr", "Lago Moësola auf der Passhöhe"] },
    spluegen: { region: "GR", pass: "Splügenpass", height: 2113, winter: "Wintersperre ca. Nov – Mai", notes: ["Grenzpass nach Italien (Passo dello Spluga)", "Enge Kehren auf beiden Seiten, Südrampe mit Galerien"] },
    ofen: { region: "GR", pass: "Ofenpass", height: 2149, winter: "ganzjährig offen", notes: ["Durch den Schweizerischen Nationalpark: nur auf Parkplätzen anhalten", "Weiter ins Val Müstair (UNESCO-Kloster)"] },
    umbrail: { region: "GR", pass: "Umbrailpass", height: 2501, winter: "Wintersperre ca. Nov – Mai/Juni", notes: ["Höchster Strassenpass der Schweiz", "Oben Anschluss an das Stilfserjoch (IT)", "Abschnitt teilweise sehr schmal"] },
    lenzerheide: { region: "GR", pass: "Lenzerheide (Valbella)", height: 1549, winter: "ganzjährig offen", notes: ["Hauptverbindung Chur – Engadin", "Heidsee auf der Höhe"] },
    tremola: { region: "CH", pass: "Gotthardpass", height: 2106, winter: "Wintersperre ca. Okt/Nov – Mai/Juni", notes: ["Tremola: Kopfsteinpflaster – bei Nässe rutschig", "Kanton Tessin / Uri"] },
    furka: { region: "CH", pass: "Furkapass", height: 2429, winter: "Wintersperre ca. Okt – Juni", notes: ["Hotel Belvédère am Rhonegletscher", "Kanton Uri / Wallis"] },
    grimsel: { region: "CH", pass: "Grimselpass", height: 2164, winter: "Wintersperre ca. Okt – Mai/Juni", notes: ["Totensee und Grimselsee", "Kanton Wallis / Bern"] },
    susten: { region: "CH", pass: "Sustenpass", height: 2224, winter: "Wintersperre ca. Okt – Juni", notes: ["Scheiteltunnel auf 2260 m", "Steingletscher auf der Berner Seite", "Kanton Bern / Uri"] },
    klausen: { region: "CH", pass: "Klausenpass", height: 1948, winter: "Wintersperre ca. Okt/Nov – Mai/Juni", notes: ["Urnerboden: grösste Alp der Schweiz", "Kanton Uri / Glarus"] },
    nufenen: { region: "CH", pass: "Nufenenpass", height: 2478, winter: "Wintersperre ca. Okt – Juni", notes: ["Höchster Strassenpass ganz auf Schweizer Boden", "Kanton Wallis / Tessin"] },
    malbun: { region: "FL", pass: "Malbun", height: 1600, winter: "ganzjährig offen", notes: ["Kulmtunnel zwischen Triesenberg und Steg", "Steile Rampe ab Vaduz mit Kehren"] },
    runde_engadin: { region: "TOUR", pass: "Albula & Flüela", height: 2383, winter: "fahrbar ca. Juni – Oktober (Albula)", notes: ["Tagesrunde, ca. 4–5 Std. mit Pausen", "Tankstellen in Davos, Zernez, Bergün"] },
    runde_3paesse: { region: "TOUR", pass: "Grimsel, Furka, Susten", height: 2429, winter: "fahrbar ca. Juni – Oktober", notes: ["Klassiker der Zentralschweiz – am Wochenende viel Betrieb", "Am besten unter der Woche früh starten"] },
    // Klassiker-Rundtouren (data/tours.json)
    runde_stelvio: { region: "TOUR", pass: "Ofen · Umbrail · Stelvio · Reschen", height: 2757, winter: "fahrbar ca. Juni – Oktober (Umbrail, Stelvio)", notes: ["Drei Länder an einem Tag: Schweiz, Italien, Österreich", "Ca. 5–6 Std. reine Fahrzeit – früh starten, am Stelvio viel Betrieb", "Tanken günstig im Val Müstair und in Nauders"] },
    runde_livigno: { region: "TOUR", pass: "Bernina · Forcola · Munt la Schera", height: 2328, winter: "fahrbar ca. Juni – Oktober (Forcola)", notes: ["Tunnel Munt la Schera: einspurig mit Ampel, Maut", "Livigno ist Zollfreigebiet – günstig tanken, Freimengen beachten"] },
    runde_bormio: { region: "TOUR", pass: "Gavia · Mortirolo", height: 2621, winter: "fahrbar ca. Juni – September (Gavia)", notes: ["Mortirolo bis 18 % und sehr eng – nichts für Anfänger", "Gavia-Südrampe schmal, teils ohne Leitplanken"] },
    runde_spluegen: { region: "TOUR", pass: "Splügen · Maloja · Julier", height: 2284, winter: "fahrbar ca. Juni – Oktober (Splügen)", notes: ["Via Mala-Schlucht: kurzer Halt lohnt sich", "Splügen-Südrampe mit engen Kehren und Galerien", "Ausweis mitnehmen (Grenze Italien)"] },
    runde_gotthard: { region: "TOUR", pass: "Oberalp · Lukmanier · Gotthard", height: 2106, winter: "fahrbar ca. Juni – Oktober", notes: ["Auf Wunsch über die Tremola (Kopfsteinpflaster)", "Bleniotal und Leventina: Tessiner Grotti für die Pause"] },
    runde_bernardino: { region: "TOUR", pass: "San Bernardino · Lukmanier", height: 2065, winter: "fahrbar ca. Juni – Oktober (San Bernardino)", notes: ["Alte Passstrasse statt A13-Tunnel – auf der Passhöhe der Lago Moësola", "Lange Tagestour, ca. 5 Std. Fahrzeit", "Bellinzona: drei Burgen (UNESCO) für die Mittagspause"] },
    runde_nufenen: { region: "TOUR", pass: "Furka · Nufenen · Gotthard", height: 2478, winter: "fahrbar ca. Juni – September", notes: ["Hotel Belvédère am Rhonegletscher (Furka)", "Kurz, aber drei hohe Pässe – ideal als Halbtagestour ab Andermatt"] },
    runde_klausen: { region: "TOUR", pass: "Oberalp · Klausen", height: 2044, winter: "fahrbar ca. Juni – Oktober", notes: ["Lange Tagestour, ca. 6 Std. Fahrzeit", "Urnerboden: grösste Alp der Schweiz"] },
    runde_silvretta: { region: "TOUR", pass: "Flüela · Silvretta", height: 2383, winter: "fahrbar ca. Juni – Oktober (Silvretta)", notes: ["Silvretta-Hochalpenstrasse: Maut", "Vier Länder inkl. Liechtenstein – Ausweis mitnehmen", "Sehr lange Runde – zwei Tage mit Übernachtung im Paznaun lohnen sich"] },
    runde_arlberg: { region: "TOUR", pass: "Arlberg · Silvretta", height: 2032, winter: "fahrbar ca. Juni – Oktober (Silvretta)", notes: ["Silvretta-Hochalpenstrasse: Maut", "Alte Arlbergstrasse statt Tunnel"] },
    runde_vorarlberg: { region: "TOUR", pass: "Furkajoch · Faschinajoch", height: 1761, winter: "fahrbar ca. Juni – Oktober (Furkajoch)", notes: ["Schmale Bergstrassen mit wenig Verkehr", "Kurze Anfahrt aus Liechtenstein oder dem Rheintal"] },
    runde_albula_julier: { region: "TOUR", pass: "Albula · Julier", height: 2312, winter: "fahrbar ca. Juni – Oktober (Albula)", notes: ["Albula schmal und kurvig – Cars und Anhänger meiden ihn", "Bergün: Bahnmuseum und Viadukte"] },
    runde_veltlin: { region: "TOUR", pass: "Bernina · Maloja", height: 2328, winter: "Bernina und Maloja ganzjährig offen", notes: ["Veltliner Weinberge und Comersee-Spitze", "Ausweis mitnehmen (Grenze Italien)"] },
    runde_landwasser: { region: "TOUR", pass: "Lenzerheide · Wolfgang", height: 1631, winter: "ganzjährig fahrbar", notes: ["Landwasserviadukt bei Filisur (kurzer Abstecher)", "Ideal für den Feierabend oder als Einsteigerrunde"] },
    runde_davos_thusis: { region: "TOUR", pass: "Wolfgang · Davos", height: 1631, winter: "ganzjährig fahrbar", notes: ["Zügenschlucht und Landwasserviadukt", "Schinschlucht zwischen Tiefencastel und Thusis"] },
    runde_arosa: { region: "TOUR", pass: "Arosa · Lenzerheide", height: 1775, winter: "ganzjährig fahrbar", notes: ["Arosastrasse: 365 Kurven, hoch und wieder runter", "Tschiertschen: enge Bergstrasse über Praden"] },
    runde_safiental: { region: "TOUR", pass: "Safiental · Tenna", height: 1650, winter: "ganzjährig fahrbar, Talstrasse schmal", notes: ["Safiental: schmal, Ausweichstellen nutzen, Postauto hat Vortritt", "Rheinschlucht (Ruinaulta) bei Versam"] },
    runde_surselva: { region: "TOUR", pass: "Vals · Vrin · Obersaxen", height: 1500, winter: "ganzjährig fahrbar", notes: ["Valser Schluchtstrasse mit Tunnels", "Vrin: Walserdorf am Talende der Lumnezia"] },
    runde_avers: { region: "TOUR", pass: "Juf (Avers)", height: 2126, winter: "ganzjährig fahrbar, Wintersperre bei Lawinengefahr möglich", notes: ["Juf: höchstes ganzjährig bewohntes Dorf Europas", "Averser Schlucht mit Galerien – Postauto hat Vortritt"] },
    runde_praettigau: { region: "TOUR", pass: "St. Antönien · Sertig", height: 1861, winter: "ganzjährig fahrbar", notes: ["Schuders: sehr enge Kehren", "Sertig: Seitental von Davos mit Wasserfall"] },
    runde_unterengadin: { region: "TOUR", pass: "Samnaun · Ftan", height: 1840, winter: "ganzjährig fahrbar", notes: ["Samnaun: zollfrei tanken", "Galerien zwischen Martina und Samnaun"] },
    runde_bergell_muestair: { region: "TOUR", pass: "Ofenpass · Lü", height: 2149, winter: "Ofenpass ganzjährig offen", notes: ["Nationalpark: Halteverbot ausserhalb der Parkplätze", "Lü: Kehren auf die Sonnenterrasse"] },
    runde_saentis: { region: "TOUR", pass: "Wildhaus · Schwägalp · Stoss", height: 1278, winter: "ganzjährig fahrbar", notes: ["Säntis-Schwebebahn auf der Schwägalp", "Appenzell: Altstadt für die Pause", "Stoss: steile Rampe – Bremsen schonen"] },
    runde_pragel: { region: "TOUR", pass: "Klausen · Pragel", height: 1948, winter: "fahrbar ca. Juni – Oktober (Klausen, Pragel)", notes: ["Pragel sehr schmal, am Wochenende Fahrbeschränkungen – Signalisation beachten", "Axenstrasse: Galerien am Urnersee"] },
    runde_tirol: { region: "TOUR", pass: "Piller · Hahntennjoch · Flexen", height: 1894, winter: "fahrbar ca. Juni – Oktober (Hahntennjoch)", notes: ["Hahntennjoch: Fahrverbot für laute Motorräder (Standgeräusch über 95 dB)", "Ausweis mitnehmen (Grenze Österreich)"] },
    runde_kunkels: { region: "TOUR", pass: "Kunkels · St. Luzisteig", height: 1357, winter: "fahrbar ca. Mai – Oktober (Kunkels)", notes: ["Kunkelspass: schmal, teils einspurig – Nordseite nach Vättis teils Naturbelag, darum hin und zurück ab Tamins", "Taminaschlucht bei Pfäfers (Altes Bad)", "Ausweis mitnehmen (Liechtenstein)"] },
    runde_schwyz: { region: "TOUR", pass: "Ibergeregg · Sattelegg · Etzel · Raten", height: 1406, winter: "meist ganzjährig fahrbar", notes: ["Einsiedeln: Kloster für die Pause", "Sattelegg und Wägital: schmal, am Wochenende viele Töffs"] },
    runde_bergell: { region: "TOUR", pass: "Maloja · Soglio", height: 1815, winter: "ganzjährig fahrbar", notes: ["Maloja-Kehren", "Soglio: schmale Zufahrt, oben parkieren"] },
  },
  // Pässe ohne eigene 3D-Strecke: als Zwischenziel, für «Pässe verbinden» und «Pässe sammeln» (Strassen Ausland: Overture Maps / OSM)
  summits: [
    { id: "stelvio", region: "IT", pass: "Stilfserjoch (Stelvio)", height: 2757, lon: 10.4527, lat: 46.5286, winter: "Wintersperre ca. Nov – Mai/Juni", notes: ["48 nummerierte Kehren auf der Trafoier Seite, 40 nach Bormio", "Über den Umbrail direkt aus dem Val Müstair erreichbar"] },
    { id: "gavia", region: "IT", pass: "Passo di Gavia", height: 2621, lon: 10.4875, lat: 46.3436, winter: "Wintersperre ca. Okt – Juni", notes: ["Südseite sehr schmal, teils ohne Leitplanken", "Bormio – Santa Caterina – Ponte di Legno"] },
    { id: "mortirolo", region: "IT", pass: "Passo del Mortirolo", height: 1852, lon: 10.2997, lat: 46.2433, winter: "Wintersperre ca. Nov – April", notes: ["Sehr steil (bis 18 %) und schmal", "Legende aus dem Giro d'Italia"] },
    { id: "forcola", region: "IT", pass: "Forcola di Livigno", height: 2315, lon: 10.0517, lat: 46.4383, winter: "Wintersperre ca. Nov – Mai", notes: ["Zollstelle – Verbindung Berninapass ↔ Livigno (zollfreies Tanken)"] },
    { id: "eira", region: "IT", pass: "Passo d'Eira", height: 2208, lon: 10.1663, lat: 46.53829, winter: "meist ganzjährig offen", notes: ["Livigno – Trepalle, höchstes Dorf Italiens"] },
    { id: "foscagno", region: "IT", pass: "Passo del Foscagno", height: 2291, lon: 10.2194, lat: 46.4925, winter: "meist ganzjährig offen", notes: ["Zollstelle Livigno – Bormio"] },
    { id: "tonale", region: "IT", pass: "Passo del Tonale", height: 1883, lon: 10.5833, lat: 46.2583, winter: "ganzjährig offen", notes: ["Breite, schnelle Bögen – Lombardei / Trentino"] },
    { id: "aprica", region: "IT", pass: "Passo dell'Aprica", height: 1176, lon: 10.15, lat: 46.153, winter: "ganzjährig offen", notes: ["Veltlin – Val Camonica, Anschluss Mortirolo"] },
    { id: "reschen", region: "AT", pass: "Reschenpass", height: 1504, lon: 10.5194, lat: 46.8367, winter: "ganzjährig offen", notes: ["Reschensee mit Kirchturm im See", "Grenze Österreich / Südtirol"] },
    { id: "silvretta", region: "AT", pass: "Silvretta-Hochalpenstrasse (Bielerhöhe)", height: 2032, lon: 10.0947, lat: 46.9183, winter: "Wintersperre ca. Nov – Mai/Juni", notes: ["Mautstrasse", "34 Kehren, Silvrettasee auf der Bielerhöhe"] },
    { id: "arlberg", region: "AT", pass: "Arlbergpass", height: 1793, lon: 10.2108, lat: 47.1297, winter: "ganzjährig offen", notes: ["St. Anton – Stuben, Alternative zum Mauttunnel"] },
    { id: "flexen", region: "AT", pass: "Flexenpass", height: 1773, lon: 10.165, lat: 47.155, winter: "ganzjährig offen (Galerien)", notes: ["Galerien in den Felsen, weiter nach Lech"] },
    { id: "hochtannberg", region: "AT", pass: "Hochtannbergpass", height: 1679, lon: 10.0736, lat: 47.2611, winter: "meist ganzjährig offen", notes: ["Warth – Bregenzerwald"] },
    { id: "furkajoch", region: "AT", pass: "Furkajoch", height: 1761, lon: 9.7444, lat: 47.2647, winter: "Wintersperre ca. Nov – Mai", notes: ["Rankweil – Damüls, schmale Bergstrasse"] },
    { id: "faschina", region: "AT", pass: "Faschinajoch", height: 1486, lon: 9.9097, lat: 47.2639, winter: "ganzjährig offen", notes: ["Damüls – Grosses Walsertal"] },
    // Bündner Pässe ohne eigene 3D-Strecke, Nachbarkantone (swissNAMES3D «Strassenpass»), Tirol, Vorarlberg, Lombardei
    { id: "wolfgang",  region: "GR", pass: "Wolfgangpass", height: 1631, lon: 9.85397, lat: 46.8331, winter: "ganzjährig offen", notes: ["Verbindung Klosters – Davos, über dem Davosersee", "Ideal zum Kombinieren mit Flüela oder Landwasser"] },
    { id: "kunkels",  region: "GR", pass: "Kunkelspass", height: 1357, lon: 9.41157, lat: 46.85616, winter: "Wintersperre ca. Nov – Mai", notes: ["Schmale Bergstrasse Tamins – Vättis, teils einspurig", "Tiefblick ins Rheintal bei der Foppaloch-Galerie"] },
    { id: "luzisteig",  region: "GR", pass: "St. Luzisteig", height: 713, lon: 9.52927, lat: 47.02856, winter: "ganzjährig offen", notes: ["Grenzpass Maienfeld – Balzers (FL)", "Historische Festung auf der Passhöhe"] },
    { id: "wildhaus",  region: "CH", pass: "Wildhauserpass", height: 1090, lon: 9.35048, lat: 47.20332, winter: "ganzjährig offen", notes: ["Rheintal (Gams) – Toggenburg, Blick auf die Churfirsten", "Kanton St. Gallen"] },
    { id: "schwaegalp",  region: "CH", pass: "Schwägalp", height: 1278, lon: 9.30341, lat: 47.25339, winter: "ganzjährig offen", notes: ["Am Fuss des Säntis (Schwebebahn)", "Neu St. Johann – Urnäsch, Kantone St. Gallen / Appenzell AR"] },
    { id: "ricken",  region: "CH", pass: "Rickenpass", height: 805, lon: 9.04686, lat: 47.26599, winter: "ganzjährig offen", notes: ["Toggenburg – Linthebene", "Kanton St. Gallen"] },
    { id: "pragel",  region: "CH", pass: "Pragelpass", height: 1550, lon: 8.86948, lat: 46.99922, winter: "Wintersperre ca. Nov – Mai", notes: ["Klöntalersee – Muotathal, sehr schmal", "Wochenende: Fahrverbot Richtung Muotathal beachten (Signalisation)", "Kantone Glarus / Schwyz"] },
    { id: "stoss",  region: "CH", pass: "Stoss", height: 942, lon: 9.46529, lat: 47.36209, winter: "ganzjährig offen", notes: ["Altstätten – Gais, steile Rampe aus dem Rheintal", "Kantone St. Gallen / Appenzell"] },
    { id: "ruppen",  region: "CH", pass: "Ruppenpass", height: 1003, lon: 9.50269, lat: 47.39611, winter: "ganzjährig offen", notes: ["Altstätten – Trogen", "Aussicht über Rheintal und Bodensee"] },
    { id: "ceneri",  region: "CH", pass: "Monte Ceneri", height: 554, lon: 8.90684, lat: 46.13931, winter: "ganzjährig offen", notes: ["Bellinzona – Lugano, Sopraceneri / Sottoceneri", "Kanton Tessin"] },
    { id: "neggia",  region: "CH", pass: "Alpe di Neggia", height: 1395, lon: 8.84552, lat: 46.1108, winter: "Wintersperre ca. Dez – April", notes: ["Vira (Gambarogno) – Indemini: Kehren über dem Lago Maggiore", "Kanton Tessin, weiter nach Italien möglich"] },
    { id: "piller",  region: "AT", pass: "Pillerhöhe", height: 1559, lon: 10.66975, lat: 47.12301, winter: "ganzjährig offen", notes: ["Inntal (Fliess) – Pitztal (Wenns)", "Gacher Blick: Aussichtsplattform"] },
    { id: "hahntennjoch", noise: true, region: "AT", pass: "Hahntennjoch", height: 1894, lon: 10.66937, lat: 47.28789, winter: "Wintersperre ca. Nov – Mai", notes: ["Imst – Lechtal, steil und kurvig", "Lärmschutz: Fahrverbot für laute Motorräder (> 95 dB Standgeräusch)"] },
    { id: "fernpass",  region: "AT", pass: "Fernpass", height: 1216, lon: 10.83075, lat: 47.36139, winter: "ganzjährig offen", notes: ["Nassereith – Lermoos, Blick auf die Zugspitze", "Viel Verkehr an Wochenenden"] },
    { id: "kaunertal",  region: "AT", pass: "Kaunertaler Gletscherstrasse", height: 2750, lon: 10.71456, lat: 46.86486, winter: "Wintersperre ca. Nov – Mai (Gletscherskigebiet)", notes: ["Mautstrasse bis 2750 m, 29 Kehren – hoch und wieder runter", "Gepatsch-Stausee"] },
    { id: "boedele",  region: "AT", pass: "Bödele", height: 1148, lon: 9.80965, lat: 47.42128, winter: "ganzjährig offen", notes: ["Dornbirn – Bregenzerwald (Schwarzenberg)", "Kurze, kurvige Feierabendrunde"] },
    { id: "norbertshoehe",  region: "AT", pass: "Norbertshöhe", height: 1405, lon: 10.50143, lat: 46.88633, winter: "ganzjährig offen", notes: ["Nauders – Martina (CH), enge Kehren ins Inntal", "Kurzer Grenzpass Österreich / Schweiz"] },
    { id: "sanmarco",  region: "IT", pass: "Passo San Marco", height: 1992, lon: 9.62607, lat: 46.04566, winter: "Wintersperre ca. Nov – Mai", notes: ["Veltlin (Morbegno) – Val Brembana", "Lange Kehrenfolge, wenig Verkehr"] },
    { id: "vivione",  region: "IT", pass: "Passo del Vivione", height: 1828, lon: 10.20628, lat: 46.03825, winter: "Wintersperre ca. Nov – Mai", notes: ["Sehr schmal, teils einspurig – Val Paisco – Schilpario", "Für Geübte"] },
    { id: "ibergeregg", region: "CH", pass: "Ibergeregg", height: 1406, lon: 8.7332, lat: 47.01742, winter: "meist ganzjährig offen", notes: ["Schwyz – Oberiberg, Kehren über dem Talkessel Schwyz", "Blick auf die Mythen"] },
    { id: "sattelegg", region: "CH", pass: "Sattelegg", height: 1190, lon: 8.84656, lat: 47.12737, winter: "meist ganzjährig offen", notes: ["Sihlsee (Euthal) – Wägital (Vorderthal) – Siebnen", "Schmale Bergstrasse, beliebt bei Töfffahrern"] },
    { id: "etzel", region: "CH", pass: "Etzelpass", height: 950, lon: 8.77223, lat: 47.17344, winter: "ganzjährig offen", notes: ["Einsiedeln – Pfäffikon SZ, Blick auf den Zürichsee", "Gasthaus St. Meinrad auf der Passhöhe"] },
    { id: "raten", region: "CH", pass: "Raten", height: 1077, lon: 8.66354, lat: 47.14182, winter: "ganzjährig offen", notes: ["Oberägeri – Biberbrugg", "Kurze, flüssige Verbindung Zug – Einsiedeln"] },
    { id: "hulftegg", region: "CH", pass: "Hulftegg", height: 953, lon: 8.96677, lat: 47.36249, winter: "ganzjährig offen", notes: ["Toggenburg (Mühlrüti) – Tösstal (Steg)", "Kanton St. Gallen / Zürich"] },
    { id: "presolana", region: "IT", pass: "Passo della Presolana", height: 1297, lon: 10.09402, lat: 45.92966, winter: "ganzjährig offen", notes: ["Val di Scalve – Castione della Presolana, unter der Presolana-Wand", "Gut kombinierbar mit dem Passo del Vivione"] },
  ],
  /* Kurvige Ziele (auch Sackgassen: hoch und wieder runter) – für «Kurven-Stich» im Planer */
  curvyEnds: [
    {id:  "arosa", name:  "Arosa", note:  "Schanfigg: 365 Kurven von Chur hinauf", lon:  9.67769, lat:  46.77923},
    {id:  "safien", name:  "Safien Platz", note:  "Safiental: schmal, wild, kaum Verkehr", lon:  9.31614, lat:  46.68041},
    {id:  "tenna", name:  "Tenna", note:  "Aussichtsterrasse hoch über dem Safiental", lon:  9.33956, lat:  46.74749},
    {id:  "vals", name:  "Vals", note:  "Valsertal: Schluchtstrasse zur Therme", lon:  9.17972, lat:  46.61607},
    {id:  "vrin", name:  "Vrin", note:  "Val Lumnezia: Talende mit Walserdorf", lon:  9.09888, lat:  46.65486},
    {id:  "obersaxen", name:  "Obersaxen", note:  "Sonnenterrasse über der Surselva", lon:  9.09947, lat:  46.7469},
    {id:  "juf", name:  "Juf (Avers)", note:  "Avers: höchstes ganzjährig bewohntes Dorf Europas", lon:  9.57952, lat:  46.44497},
    {id:  "wergenstein", name:  "Wergenstein", note:  "Schamserberg: Kurven über dem Schams", lon:  9.40613, lat:  46.62822},
    {id:  "mutten", name:  "Mutten", note:  "Kehren hoch über der Schinschlucht", lon:  9.50354, lat:  46.67995},
    {id:  "feldis", name:  "Feldis", note:  "Domleschger Kehren auf die Sonnenterrasse", lon:  9.45233, lat:  46.78966},
    {id:  "tschiertschen", name:  "Tschiertschen", note:  "Kurvenreich über Passugg und Praden", lon:  9.6065, lat:  46.81763},
    {id: "brambrueesch", name: "Brambrüesch", note: "Chur: enge Bergstrasse auf den Hausberg", lon: 9.51301, lat: 46.81945},
    {id:  "sertig", name:  "Sertig", note:  "Davoser Seitental mit Wasserfall", lon:  9.84588, lat:  46.72999},
    {id:  "stantoenien", name:  "St. Antönien", note:  "Prättigauer Seitental, Walserdorf", lon:  9.81301, lat:  46.96996},
    {id:  "schuders", name:  "Schuders", note:  "enge Kehren hoch über Schiers", lon:  9.73688, lat:  46.99122},
    {id:  "samnaun", name:  "Samnaun", note:  "Zollfreies Hochtal mit Felsgalerien", lon:  10.3603, lat:  46.94416},
    {id:  "ftan", name:  "Ftan", note:  "Höhenstrasse über Scuol", lon:  10.24697, lat:  46.79503},
    {id:  "lue", name:  "Lü", note:  "Val Müstair: Kehren auf die Terrasse", lon:  10.36928, lat:  46.62277},
    {id:  "soglio", name:  "Soglio", note:  "Bergell: Kehren ins schönste Dorf der Schweiz", lon:  9.53813, lat:  46.34218},
    {id:  "malbun", name:  "Malbun (FL)", note:  "Triesenberg-Kehren ins Liechtensteiner Bergdorf", lon:  9.60941, lat:  47.10165},
  ],
};

/* Typische Wintersperren aus den Steckbrief-Texten («Wintersperre ca. Nov – Mai», «fahrbar ca. Juni – Oktober»).
   Grobe Faustregel ohne Gewähr: in den Rand-Monaten gilt die Monatsmitte als Wechsel. Aktuelle Lage: alpen-paesse.ch / TCS. */
(function (I) {
  const MON = { jan: 1, feb: 2, mär: 3, mar: 3, apr: 4, mai: 5, jun: 6, jul: 7, aug: 8, sep: 9, okt: 10, nov: 11, dez: 12 };
  const mon = (w) => MON[(w || "").toLowerCase().slice(0, 3)] || 0;
  /* → { from, to } geschlossene Monate (inklusive) oder null = ganzjährig */
  I.closure = function (text) {
    if (!text || /ganzjährig|meist ganzjährig/i.test(text) && !/Wintersperre ca\./.test(text)) return null;
    let m = text.match(/Wintersperre ca\.\s*([A-Za-zä]+)(?:\/([A-Za-zä]+))?\s*–\s*([A-Za-zä]+)(?:\/([A-Za-zä]+))?/);
    if (m) { const f = mon(m[1]), t = mon(m[4] || m[3]); return f && t ? { from: f, to: t } : null; }
    m = text.match(/fahrbar ca\.\s*([A-Za-zä]+)\s*–\s*([A-Za-zä]+)/);
    if (m) { const a = mon(m[1]), b = mon(m[2]); return a && b ? { from: (b % 12) + 1, to: ((a + 10) % 12) + 1, full: true } : null; }
    return null;
  };
  /* Ist ein Pass mit diesem Text am Datum d typischerweise gesperrt? */
  I.closedOn = function (text, d) {
    const c = I.closure(text);
    if (!c) return false;
    const m = d.getMonth() + 1, day = d.getDate();
    const inside = (x) => (c.from <= c.to ? x > c.from && x < c.to : x > c.from || x < c.to);
    if (inside(m)) return true;
    if (c.full && (m === c.from || m === c.to)) return true;
    if (m === c.from && m === c.to) return true;
    if (m === c.from) return day >= 15;
    if (m === c.to) return day < 15;
    return false;
  };
})(window.PFInfo);
