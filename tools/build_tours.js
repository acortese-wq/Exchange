#!/usr/bin/env node
/*
 * Passfahrt – Klassiker-Touren und Auslandpässe als 3D-Strecken
 * Urheber: Alessandro Cortese
 *
 * Routet jede Tour auf data/network.json (swissTLM3D + Overture/OSM), holt die Höhen aus dem
 * swisstopo-Gelände (tools/terrain.py, dasselbe Gelände wie in der App) und schreibt data/tours.json.
 *
 * Aufruf:  node tools/build_tours.js
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const P = require("../js/router.js");
const M = require("../js/metrics.js");

const ROOT = path.join(__dirname, "..");
const CACHE = path.join(__dirname, ".cache");
const STEP = 15; // m Punktabstand

// [Name, lon, lat]
const W = {
  Bormio: [10.3716, 46.4669], Trafoi: [10.5094, 46.5517], Prad: [10.5917, 46.6158], Stilfserjoch: [10.4527, 46.5286],
  "Santa Caterina": [10.4945, 46.4122], Gavia: [10.4875, 46.3436], "Ponte di Legno": [10.5098, 46.2593],
  Mazzo: [10.2553, 46.2575], Mortirolo: [10.2997, 46.2433], Monno: [10.3399, 46.2118],
  Berninapass: [10.0274, 46.4109], Forcola: [10.0517, 46.4383], Livigno: [10.136, 46.538],
  Eira: [10.1606, 46.5367], Trepalle: [10.18, 46.53], Foscagno: [10.2194, 46.4925],
  Tonale: [10.5833, 46.2583], Vermiglio: [10.6889, 46.2972],
  Tresenda: [10.0222, 46.1617], Aprica: [10.15, 46.153], Edolo: [10.3316, 46.1786],
  Nauders: [10.501, 46.892], Reschen: [10.5133, 46.8333], "St. Valentin": [10.5306, 46.7703], Mals: [10.548, 46.687],
  Partenen: [10.0497, 46.9672], "Bielerhöhe": [10.0947, 46.9183], "Galtür": [10.1878, 46.9681], Ischgl: [10.2914, 47.0128],
  Stuben: [10.1667, 47.1342], Arlbergpass: [10.2108, 47.1297], "St. Anton": [10.2683, 47.1286], Flexenpass: [10.165, 47.155],
  "Zürs": [10.1683, 47.1706], Lech: [10.1417, 47.2083], Warth: [10.1833, 47.2567], "Schröcken": [10.0919, 47.2583],
  Rankweil: [9.6436, 47.2711], Laterns: [9.7303, 47.2603], Furkajoch: [9.7444, 47.2647], "Damüls": [9.8917, 47.2806],
  Faschinajoch: [9.9097, 47.2639], Fontanella: [9.952, 47.24], Sonntag: [9.9046, 47.2309], "Thüringen": [9.777, 47.2],
  Feldkirch: [9.5986, 47.2381], Bludenz: [9.8167, 47.1547], Schruns: [9.9192, 47.08], "Klösterle": [10.0617, 47.1314],
  Landeck: [10.5667, 47.1394], Strengen: [10.4625, 47.1247], Pfunds: [10.5362, 46.9675],
  Zernez: [10.095, 46.6983], Ofenpass: [10.2923, 46.6397], "Santa Maria": [10.4228, 46.6008], Umbrailpass: [10.4331, 46.5415],
  Martina: [10.4636, 46.8853], Scuol: [10.2986, 46.7967], Susch: [10.0778, 46.7522], "Flüelapass": [9.9487, 46.7488],
  "St. Moritz": [9.8397, 46.4983], "Punt la Drossa": [10.1933, 46.6608], "S-chanf": [9.985, 46.6125],
  Poschiavo: [10.0597, 46.3247], Tirano: [10.1672, 46.2156], Sondrio: [9.8714, 46.1697], Morbegno: [9.5697, 46.1361],
  Chiavenna: [9.4007, 46.3201], Castasegna: [9.5161, 46.3339], Malojapass: [9.6958, 46.4001], Silvaplana: [9.7958, 46.4597],
  Julierpass: [9.7291, 46.4719], Bivio: [9.6517, 46.4697], Tiefencastel: [9.5796, 46.6613], Thusis: [9.44, 46.697],
  Zillis: [9.4433, 46.6339], "Splügen": [9.3228, 46.5506], "Splügenpass": [9.3304, 46.5055],
  "San-Bernardino-Pass": [9.1711, 46.4971], "San Bernardino": [9.1922, 46.462], Mesocco: [9.2322, 46.3936], "Roveredo GR": [9.1236, 46.2361], Bellinzona: [9.0227, 46.1946],
  Andermatt: [8.5939, 46.6356], Oberalppass: [8.6714, 46.6597], Disentis: [8.8536, 46.7033], Lukmanierpass: [8.8008, 46.5625],
  Olivone: [8.9447, 46.5297], Biasca: [8.9697, 46.3592], Faido: [8.7967, 46.4775], Airolo: [8.6097, 46.5283],
  Gotthardpass: [8.5675, 46.5594], Furkapass: [8.4153, 46.5725], Gletsch: [8.3611, 46.5625], Ulrichen: [8.3067, 46.505],
  Nufenenpass: [8.3875, 46.4778], Chur: [9.532, 46.85], Flims: [9.285, 46.835], Altdorf: [8.6444, 46.8806],
  Klausenpass: [8.8553, 46.8686], Linthal: [8.9978, 46.9203], Glarus: [9.0678, 47.0403], Sargans: [9.4447, 47.0475],
  Lenzerheide: [9.5578, 46.7275], Filisur: [9.6858, 46.6728], "Bergün": [9.7469, 46.6297], Albulapass: [9.8394, 46.5833],
  "La Punt": [9.9294, 46.5822], Wiesen: [9.7139, 46.7036], Davos: [9.8361, 46.8022], Klosters: [9.8806, 46.8697],
  "Küblis": [9.7781, 46.9147], Landquart: [9.5583, 46.9667], Vaduz: [9.5209, 47.141],
  "Arosa": [9.67769, 46.77923],
  "Safien Platz": [9.31614, 46.68041],
  "Tenna": [9.33956, 46.74749],
  "Vals": [9.17972, 46.61607],
  "Vrin": [9.09888, 46.65486],
  "Obersaxen": [9.09947, 46.7469],
  "Juf": [9.57952, 46.44497],
  "Wergenstein": [9.40613, 46.62822],
  "Mutten": [9.50354, 46.67995],
  "Feldis": [9.45233, 46.78966],
  "Tschiertschen": [9.6065, 46.81763],
  "Sertig": [9.84588, 46.72999],
  "St. Antönien": [9.81301, 46.96996],
  "Schuders": [9.73688, 46.99122],
  "Samnaun": [10.3603, 46.94416],
  "Ftan": [10.24697, 46.79503],
  "Lü": [10.36928, 46.62277],
  "Soglio": [9.53813, 46.34218],
  "Langwies": [9.708, 46.818],
  "Versam": [9.333, 46.792],
  "Bonaduz": [9.398, 46.811],
  "Ilanz": [9.2045, 46.774],
  "Andeer": [9.426, 46.603],
  "Schiers": [9.684, 46.97],
  "Ardez": [10.201, 46.774],
  "Rothenbrunnen": [9.425, 46.769],
  "Flond": [9.164, 46.766],
  "Vella": [9.17, 46.716],
  "Fuldera": [10.367, 46.607],
  "Valchava": [10.408, 46.6],
  "Promontogno": [9.555, 46.341],
  "Vicosoprano": [9.629, 46.353],
  "Alvaneu": [9.646, 46.678],
  "Savognin": [9.598, 46.597],
  "Sur": [9.63, 46.52],
  "Lantsch": [9.565, 46.677],
  "Praden": [9.588, 46.825],
  "Passugg": [9.553, 46.834],
  "Valbella": [9.554, 46.746],
  "Laax": [9.255, 46.807],
  "Trin": [9.36, 46.829],
  "Domat/Ems": [9.452, 46.834],
  // Nachbarkantone und Tirol (neue Pässe)
  "Buchs SG": [9.4717, 47.1667], Gams: [9.4417, 47.2042], Wildhaus: [9.3504, 47.2033], Unterwasser: [9.3086, 47.1975],
  "Neu St. Johann": [9.1931, 47.2303], Schwägalp: [9.3038, 47.2536], Urnäsch: [9.28, 47.3167], Appenzell: [9.4092, 47.3306],
  Gais: [9.4536, 47.3611], Stoss: [9.4654, 47.362], Altstätten: [9.5461, 47.3775], Oberriet: [9.5672, 47.3206],
  Pragelpass: [8.8695, 46.9992], Muotathal: [8.76, 46.9772], Schwyz: [8.6544, 47.0207], Brunnen: [8.6078, 46.9939],
  Flüelen: [8.6247, 46.9047], Netstal: [9.0569, 47.0633], Klöntalersee: [8.98, 47.03],
  Fliess: [10.6178, 47.1206], Pillerhöhe: [10.676, 47.135], Wenns: [10.7314, 47.1675], Imst: [10.7397, 47.2392],
  Hahntennjoch: [10.672, 47.291], Elmen: [10.5444, 47.3375], Steeg: [10.2944, 47.2417],
  Tamins: [9.4069, 46.8297], Kunkelspass: [9.4116, 46.8562], Vättis: [9.4433, 46.9108], Pfäfers: [9.5017, 46.9878],
  "Bad Ragaz": [9.5025, 47.005], Maienfeld: [9.53, 47.0094], "St. Luzisteig": [9.5292, 47.0286], Balzers: [9.5003, 47.0667],
  Trübbach: [9.4789, 47.0717],
  Ibergeregg: [8.7333, 47.0174], Oberiberg: [8.7797, 47.039], Unteriberg: [8.8036, 47.0597], Euthal: [8.8167, 47.0967],
  Sattelegg: [8.8466, 47.1274], Vorderthal: [8.9017, 47.1217], Siebnen: [8.8986, 47.1747], Lachen: [8.8536, 47.1928],
  "Pfäffikon SZ": [8.7781, 47.2014], Etzelpass: [8.7722, 47.1734], Einsiedeln: [8.7525, 47.1286], Biberbrugg: [8.7217, 47.1533],
  Raten: [8.6637, 47.1418], Oberägeri: [8.6136, 47.1361], Sattel: [8.6361, 47.0822],
};
const wp = (...names) => names.map((n) => { if (!W[n]) throw new Error("Wegpunkt fehlt: " + n); return { name: n, lon: W[n][0], lat: W[n][1] }; });

const TOURS = [
  // ---- Auslandpässe (eigene 3D-Strecke, id = Pass-ID)
  { id: "stelvio", name: "Stilfserjoch (Stelvio)", desc: "Die Königin der Alpenpässe: 48 nummerierte Kehren von Trafoi hinauf, auf der Bormio-Seite weitere 40 – Pflicht für jeden Töfffahrer.", w: wp("Prad", "Trafoi", "Stilfserjoch", "Bormio") },
  { id: "gavia", name: "Passo di Gavia", desc: "Wild und hochalpin: von Bormio über Santa Caterina zum Gaviasee, die Südrampe nach Ponte di Legno ist schmal und spektakulär.", w: wp("Bormio", "Santa Caterina", "Gavia", "Ponte di Legno") },
  { id: "mortirolo", name: "Passo del Mortirolo", desc: "Giro-Legende: von Mazzo mit bis 18 % Steigung und unzähligen engen Kehren – nur für Geübte.", w: wp("Mazzo", "Mortirolo", "Monno") },
  { id: "forcola", name: "Forcola di Livigno", desc: "Vom Berninapass über die Zollstelle hinunter ins zollfreie Livigno – kurz, hoch und mit herrlichem Blick.", w: wp("Berninapass", "Forcola", "Livigno") },
  { id: "foscagno", name: "Passo d'Eira & Foscagno", desc: "Livigno – Trepalle – Bormio: zwei Pässe am Stück durch das höchste Dorf Italiens.", w: wp("Livigno", "Eira", "Trepalle", "Foscagno", "Bormio") },
  { id: "tonale", name: "Passo del Tonale", desc: "Breit ausgebaut mit schnellen Bögen zwischen Lombardei und Trentino – ideal zum Gleiten.", w: wp("Ponte di Legno", "Tonale", "Vermiglio") },
  { id: "aprica", name: "Passo dell'Aprica", desc: "Vom Veltlin hinauf nach Aprica und hinunter ins Val Camonica – Zubringer zum Mortirolo.", w: wp("Tresenda", "Aprica", "Edolo") },
  { id: "reschen", name: "Reschenpass", desc: "Über Nauders zum Reschensee mit dem Kirchturm im Wasser und hinunter in den Vinschgau.", w: wp("Nauders", "Reschen", "St. Valentin", "Mals") },
  { id: "silvretta", name: "Silvretta-Hochalpenstrasse", desc: "Mautstrasse mit 34 Kehren vom Montafon zur Bielerhöhe und hinunter ins Paznaun.", w: wp("Partenen", "Bielerhöhe", "Galtür") },
  { id: "arlberg", name: "Arlbergpass", desc: "Die alte Passstrasse von Stuben nach St. Anton – Alternative zum Mauttunnel.", w: wp("Stuben", "Arlbergpass", "St. Anton") },
  { id: "flexen", name: "Flexenpass", desc: "Durch die Felsgalerien von Stuben hinauf nach Zürs und Lech.", w: wp("Stuben", "Flexenpass", "Zürs", "Lech") },
  { id: "hochtannberg", name: "Hochtannbergpass", desc: "Von Lech über Warth zum Hochtannberg und hinunter nach Schröcken.", w: wp("Lech", "Warth", "Schröcken") },
  { id: "furkajoch", name: "Furkajoch", desc: "Schmale Bergstrasse von Rankweil durchs Laternsertal nach Damüls – viel Kurven, wenig Verkehr.", w: wp("Rankweil", "Laterns", "Furkajoch", "Damüls") },
  { id: "faschina", name: "Faschinajoch", desc: "Von Damüls übers Faschinajoch ins Grosse Walsertal (Biosphärenpark).", w: wp("Damüls", "Faschinajoch", "Fontanella", "Sonntag", "Thüringen") },
  // ---- Klassiker-Rundtouren
  { id: "runde_stelvio", tour: true, name: "Dreiländer-Runde: Ofen – Umbrail – Stelvio – Reschen", desc: "Der Klassiker schlechthin: Nationalpark, Val Müstair, über den Umbrail aufs Stilfserjoch, die 48 Kehren hinunter nach Trafoi, durch den Vinschgau zum Reschensee und übers Unterengadin zurück.", w: wp("Zernez", "Ofenpass", "Santa Maria", "Umbrailpass", "Stilfserjoch", "Trafoi", "Prad", "Mals", "Reschen", "Nauders", "Martina", "Scuol", "Zernez") },
  { id: "runde_livigno", tour: true, name: "Livigno-Runde: Bernina – Forcola – Munt la Schera", desc: "Engadin pur: über den Berninapass und die Forcola ins zollfreie Livigno, durch den einspurigen Tunnel Munt la Schera (Maut, Ampel) zurück ins Engadin.", w: wp("St. Moritz", "Berninapass", "Forcola", "Livigno", "Punt la Drossa", "Zernez", "S-chanf", "St. Moritz") },
  { id: "runde_bormio", tour: true, name: "Gavia–Mortirolo-Runde ab Bormio", desc: "Zwei Giro-Legenden an einem Tag: hinauf zum Gavia, hinunter ins Val Camonica, über den steilen Mortirolo ins Veltlin und zurück nach Bormio.", w: wp("Bormio", "Santa Caterina", "Gavia", "Ponte di Legno", "Monno", "Mortirolo", "Mazzo", "Bormio") },
  { id: "runde_spluegen", tour: true, name: "Splügen–Maloja–Julier-Runde", desc: "Durch die Via Mala zum Splügen, die Kehren hinunter nach Chiavenna, durchs Bergell und die Maloja-Kehren hinauf, über den Julier zurück – drei Pässe, zwei Länder.", w: wp("Thusis", "Zillis", "Splügen", "Splügenpass", "Chiavenna", "Castasegna", "Malojapass", "Silvaplana", "Julierpass", "Bivio", "Tiefencastel", "Thusis") },
  { id: "runde_gotthard", tour: true, name: "Gotthard-Runde: Oberalp – Lukmanier – Gotthard", desc: "Rund um das Gotthardmassiv: Oberalp ins Bündner Oberland, über den Lukmanier ins Bleniotal, durch die Leventina und über den Gotthard zurück nach Andermatt.", w: wp("Andermatt", "Oberalppass", "Disentis", "Lukmanierpass", "Olivone", "Biasca", "Faido", "Airolo", "Gotthardpass", "Andermatt") },
  { id: "runde_bernardino", tour: true, name: "San Bernardino – Lukmanier-Runde ab Chur", desc: "Durch die Via Mala und das Rheinwald auf die alte San-Bernardino-Passstrasse (nicht durch den Tunnel), das Misox hinunter nach Bellinzona, durchs Bleniotal über den Lukmanier nach Disentis und durch die Rheinschlucht zurück nach Chur.", w: wp("Chur", "Thusis", "Zillis", "Splügen", "San-Bernardino-Pass", "San Bernardino", "Mesocco", "Roveredo GR", "Bellinzona", "Biasca", "Olivone", "Lukmanierpass", "Disentis", "Ilanz", "Flims", "Chur") },
  { id: "runde_nufenen", tour: true, name: "Furka–Nufenen–Gotthard-Runde", desc: "Drei Hochpässe in knapp 110 km: Furka mit Rhonegletscher, Nufenen als höchster Schweizer Pass und der Gotthard zurück.", w: wp("Andermatt", "Furkapass", "Gletsch", "Ulrichen", "Nufenenpass", "Airolo", "Gotthardpass", "Andermatt") },
  { id: "runde_klausen", tour: true, name: "Klausen–Oberalp-Runde ab Chur", desc: "Grosse Tagestour: durch die Rheinschlucht ins Oberland, über den Oberalp nach Andermatt, ins Urnerland und über den Klausen mit dem Urnerboden, via Glarus und Walensee zurück.", w: wp("Chur", "Flims", "Disentis", "Oberalppass", "Andermatt", "Altdorf", "Klausenpass", "Linthal", "Glarus", "Sargans", "Chur") },
  { id: "runde_silvretta", tour: true, name: "Silvretta–Flüela-Runde (CH · AT · FL)", desc: "Die grosse Dreiländer-Runde: Flüela, Unterengadin, Inntal, Paznaun, Silvretta-Hochalpenstrasse, Montafon, Liechtenstein und das Prättigau.", w: wp("Davos", "Flüelapass", "Susch", "Scuol", "Martina", "Pfunds", "Landeck", "Ischgl", "Galtür", "Bielerhöhe", "Partenen", "Schruns", "Bludenz", "Feldkirch", "Vaduz", "Landquart", "Klosters", "Davos") },
  { id: "runde_arlberg", tour: true, name: "Arlberg–Silvretta-Runde", desc: "Vom Klostertal über den Arlberg nach St. Anton, durchs Paznaun zur Silvretta und durchs Montafon zurück.", w: wp("Bludenz", "Klösterle", "Stuben", "Arlbergpass", "St. Anton", "Strengen", "Landeck", "Ischgl", "Galtür", "Bielerhöhe", "Partenen", "Schruns", "Bludenz") },
  { id: "runde_vorarlberg", tour: true, name: "Vorarlberger Jöcher: Furkajoch – Faschina", desc: "Kurvenreiche Runde ab Feldkirch über das Furkajoch nach Damüls und das Faschinajoch ins Grosse Walsertal.", w: wp("Feldkirch", "Rankweil", "Laterns", "Furkajoch", "Damüls", "Faschinajoch", "Fontanella", "Sonntag", "Thüringen", "Feldkirch") },
  { id: "runde_albula_julier", tour: true, name: "Albula–Julier-Runde ab Chur", desc: "Über die Lenzerheide ins Albulatal, den schmalen Albulapass ins Engadin und über den Julier zurück – mit Abstecher über Thusis.", w: wp("Chur", "Lenzerheide", "Tiefencastel", "Filisur", "Bergün", "Albulapass", "La Punt", "St. Moritz", "Silvaplana", "Julierpass", "Bivio", "Tiefencastel", "Thusis", "Chur") },
  { id: "runde_veltlin", tour: true, name: "Bernina–Veltlin–Maloja-Runde", desc: "Über den Bernina ins Puschlav, durchs Veltlin an den Comersee, via Chiavenna und Bergell die Maloja-Kehren hinauf zurück ins Engadin.", w: wp("St. Moritz", "Berninapass", "Poschiavo", "Tirano", "Sondrio", "Morbegno", "Chiavenna", "Castasegna", "Malojapass", "Silvaplana", "St. Moritz") },
  { id: "runde_landwasser", tour: true, name: "Landwasser–Prättigau-Runde", desc: "Gemütliche Halbtagesrunde: Lenzerheide, durch die Zügenschlucht nach Davos, Wolfgang und das Prättigau hinunter.", w: wp("Chur", "Lenzerheide", "Tiefencastel", "Wiesen", "Davos", "Klosters", "Küblis", "Landquart", "Chur") },
  // ---- Bündner Kurvenrunden (auch mit Stichstrassen: hoch und wieder runter)
  { id: "runde_davos_thusis", tour: true, name: "Chur – Davos – Tiefencastel – Thusis", desc: "Die grosse Bündner Runde: durchs Prättigau nach Klosters und Davos, die Zügenschlucht hinunter nach Tiefencastel, durch die Schinschlucht nach Thusis und das Domleschg zurück nach Chur.", w: wp("Chur", "Landquart", "Schiers", "Küblis", "Klosters", "Davos", "Wiesen", "Alvaneu", "Tiefencastel", "Thusis", "Rothenbrunnen", "Domat/Ems", "Chur") },
  { id: "runde_arosa", tour: true, stich: true, name: "Arosa – Lenzerheide: 365 Kurven", desc: "Die legendäre Arosastrasse mit ihren 365 Kurven hinauf und wieder hinunter ins Schanfigg, danach über Passugg und Praden nach Tschiertschen, zurück und über die Lenzerheide ins Albulatal und durchs Domleschg.", w: wp("Chur", "Langwies", "Arosa", "Langwies", "Chur", "Passugg", "Praden", "Tschiertschen", "Praden", "Passugg", "Valbella", "Lenzerheide", "Lantsch", "Tiefencastel", "Thusis", "Rothenbrunnen", "Chur") },
  { id: "runde_safiental", tour: true, stich: true, name: "Safiental – Rheinschlucht – Flims", desc: "Durch die Rheinschlucht nach Versam, das schmale, wilde Safiental hinauf bis Safien Platz und mit Abstecher nach Tenna wieder hinaus, über Ilanz, Laax und Flims zurück.", w: wp("Chur", "Bonaduz", "Versam", "Tenna", "Safien Platz", "Versam", "Ilanz", "Laax", "Flims", "Trin", "Chur") },
  { id: "runde_surselva", tour: true, stich: true, name: "Vals – Lumnezia – Obersaxen", desc: "Kurvenjagd in der Surselva: die Schluchtstrasse nach Vals, über Vella ins hinterste Lumnezia nach Vrin, hinauf auf die Sonnenterrasse Obersaxen und über Flims zurück.", w: wp("Ilanz", "Vals", "Vella", "Vrin", "Vella", "Ilanz", "Flond", "Obersaxen", "Flond", "Ilanz", "Laax", "Flims", "Trin", "Bonaduz", "Versam", "Ilanz") },
  { id: "runde_avers", tour: true, stich: true, name: "Via Mala – Avers bis Juf – Schamserberg", desc: "Durch die Via Mala ins Schams, die Averser Schlucht hinauf bis Juf (2126 m, höchstes ganzjährig bewohntes Dorf Europas), zurück und über den kurvigen Schamserberg nach Wergenstein, via Mutten zurück nach Thusis.", w: wp("Thusis", "Zillis", "Andeer", "Juf", "Andeer", "Wergenstein", "Andeer", "Zillis", "Thusis", "Mutten", "Thusis") },
  { id: "runde_praettigau", tour: true, stich: true, name: "Prättigau: Schuders – St. Antönien – Sertig", desc: "Die engen Kehren nach Schuders, das Walserdorf St. Antönien, über Klosters und Davos ins Sertigtal und über Wolfgang zurück.", w: wp("Landquart", "Schiers", "Schuders", "Schiers", "Küblis", "St. Antönien", "Küblis", "Klosters", "Davos", "Sertig", "Davos", "Klosters", "Küblis", "Landquart") },
  { id: "runde_unterengadin", tour: true, stich: true, name: "Unterengadin – Samnaun – Ftan", desc: "Von Scuol durchs Inntal nach Martina, die Felsgalerien hinauf ins zollfreie Samnaun, zurück und über die Höhenstrasse nach Ftan und Ardez.", w: wp("Scuol", "Martina", "Samnaun", "Martina", "Scuol", "Ftan", "Ardez", "Scuol") },
  { id: "runde_bergell_muestair", tour: true, stich: true, name: "Ofenpass – Val Müstair – Lü", desc: "Über den Ofenpass durch den Nationalpark ins Val Müstair, die Kehren hinauf nach Lü und zurück ins Engadin.", w: wp("Zernez", "Ofenpass", "Fuldera", "Lü", "Fuldera", "Valchava", "Santa Maria", "Valchava", "Fuldera", "Ofenpass", "Zernez") },
  { id: "runde_bergell", tour: true, stich: true, name: "Maloja – Bergell – Soglio", desc: "Die Maloja-Kehren hinunter ins Bergell, die schmale Strasse hinauf nach Soglio («Schwelle zum Paradies») und wieder zurück übers Engadin.", w: wp("St. Moritz", "Silvaplana", "Malojapass", "Vicosoprano", "Promontogno", "Soglio", "Promontogno", "Vicosoprano", "Malojapass", "Silvaplana", "St. Moritz") },
  // ---- Nachbarkantone, Liechtenstein und Tirol
  { id: "runde_saentis", tour: true, name: "Säntis-Runde: Wildhaus – Schwägalp – Stoss", desc: "Vom Rheintal über den Wildhauserpass ins Toggenburg, unter dem Säntis über die Schwägalp ins Appenzellerland und über den Stoss steil hinunter ins Rheintal.", w: wp("Buchs SG", "Gams", "Wildhaus", "Unterwasser", "Neu St. Johann", "Schwägalp", "Urnäsch", "Appenzell", "Gais", "Stoss", "Altstätten", "Oberriet", "Buchs SG") },
  { id: "runde_pragel", tour: true, name: "Klausen–Pragel-Runde", desc: "Über den Klausen mit dem Urnerboden nach Altdorf, der Axenstrasse entlang nach Schwyz, durchs Muotathal über den schmalen Pragelpass und dem Klöntalersee entlang zurück nach Glarus.", w: wp("Glarus", "Linthal", "Klausenpass", "Altdorf", "Flüelen", "Brunnen", "Schwyz", "Muotathal", "Pragelpass", "Klöntalersee", "Netstal", "Glarus") },
  { id: "runde_tirol", tour: true, name: "Tiroler Pässe: Piller – Hahntennjoch – Flexen", desc: "Von Landeck über die Pillerhöhe ins Pitztal, nach Imst und über das steile Hahntennjoch ins Lechtal, via Warth und Lech über den Flexenpass nach St. Anton und zurück nach Landeck.", w: wp("Landeck", "Fliess", "Pillerhöhe", "Wenns", "Imst", "Hahntennjoch", "Elmen", "Steeg", "Warth", "Lech", "Zürs", "Flexenpass", "St. Anton", "Landeck") },
  { id: "runde_kunkels", tour: true, stich: true, name: "Kunkels – St. Luzisteig – Taminatal", desc: "Von Tamins die schmale Strasse hinauf auf den Kunkelspass und zurück, über Landquart und Maienfeld auf die St. Luzisteig nach Liechtenstein, durchs Rheintal nach Bad Ragaz und ins wilde Taminatal bis Vättis.", w: wp("Chur", "Tamins", "Kunkelspass", "Tamins", "Chur", "Landquart", "Maienfeld", "St. Luzisteig", "Balzers", "Trübbach", "Sargans", "Bad Ragaz", "Pfäfers", "Vättis", "Pfäfers", "Bad Ragaz", "Landquart", "Chur") },
  { id: "runde_schwyz", tour: true, name: "Schwyzer Voralpen: Ibergeregg – Sattelegg – Etzel – Raten", desc: "Vier Voralpenpässe an einem Tag: von Schwyz über die Ibergeregg ins Ybrig, am Sihlsee vorbei über die Sattelegg ins Wägital, dem Zürichsee entlang und über den Etzel nach Einsiedeln, über den Raten nach Oberägeri und via Sattel zurück.", w: wp("Schwyz", "Ibergeregg", "Oberiberg", "Unteriberg", "Euthal", "Sattelegg", "Vorderthal", "Siebnen", "Lachen", "Pfäffikon SZ", "Etzelpass", "Einsiedeln", "Biberbrugg", "Raten", "Oberägeri", "Sattel", "Schwyz") },
];

function waypointsAlong(coords, w) {
  const s = M.cumulative(coords);
  const out = [];
  let j0 = 0;
  for (const p of w) {
    let best = -1, bd = Infinity;
    for (let j = j0; j < coords.length; j++) {
      const d = P.dist(coords[j][0], coords[j][1], p.lon, p.lat);
      if (d < bd) { bd = d; best = j; }
      if (bd < 30 && d > 1000) break; // nächstes Vorkommen gefunden, weiter weg → Schluss
    }
    j0 = best;
    out.push({ name: p.name, km: +(s[best] / 1000).toFixed(2), lon: coords[best][0], lat: coords[best][1], h: coords[best][2], off: Math.round(bd) });
  }
  return out;
}

function encode(coords) {
  const out = [];
  let px = 0, py = 0, ph = 0;
  for (const c of coords) {
    const x = Math.round(c[0] * 1e5), y = Math.round(c[1] * 1e5), h = Math.round(c[2] * 10);
    out.push(x - px, y - py, h - ph);
    px = x; py = y; ph = h;
  }
  return out;
}

function main() {
  const net = new P.Network(JSON.parse(fs.readFileSync(path.join(ROOT, "data", "network.json"))));
  const geo = [];
  for (const t of TOURS) {
    // Wegpunkte auf die Strasse einrasten → liegen exakt auf der Route (wichtig bei Hin- und Rückweg)
    t.w = t.w.map((p) => { const sn = net.snap(p.lon, p.lat, { noHighway: true }) || net.snap(p.lon, p.lat); return sn ? Object.assign({}, p, { lon: sn.lon, lat: sn.lat }) : p; });
    const r = net.route(t.w.map((p) => [p.lon, p.lat]), "curvy", { avoidRepeat: true, repeatFactor: 4 });
    if (!r) throw new Error("Keine Route: " + t.id);
    const c = P.resample(r.coords, STEP);
    geo.push(c);
    console.log(`${t.id.padEnd(22)} ${r.lengthKm.toFixed(0).padStart(4)} km, ${c.length} Punkte, Wiederholung ${(P.repeatShare(r.coords) * 100).toFixed(0)} %`);
  }
  fs.mkdirSync(CACHE, { recursive: true });
  const inF = path.join(CACHE, "tour_pts.json"), outF = path.join(CACHE, "tour_h.json");
  fs.writeFileSync(inF, JSON.stringify([].concat(...geo.map((c) => c.map((p) => [p[0], p[1]])))));
  const pr = spawnSync("python3", [path.join(__dirname, "terrain.py"), inF, outF], { stdio: "inherit" });
  if (pr.status !== 0) throw new Error("Höhen fehlgeschlagen");
  const H = JSON.parse(fs.readFileSync(outF));
  let k = 0;
  const routes = TOURS.map((t, i) => {
    const c3 = geo[i].map((p) => [+p[0].toFixed(6), +p[1].toFixed(6), H[k++]]);
    const fixed = P.fixStructures(c3);
    const coords = fixed.coords.map((p) => [p[0], p[1], Math.round(p[2] * 10) / 10]);
    const m = M.analyze(coords);
    const wps = waypointsAlong(coords, t.w);
    const far = wps.filter((x) => x.off > 1500);
    if (far.length) console.warn(`  ⚠ ${t.id}: Wegpunkt weit neben der Route: ${far.map((x) => `${x.name} ${x.off} m`).join(", ")}`);
    const hs = coords.map((p) => p[2]);
    let up = 0;
    for (let j = 1; j < hs.length; j++) up += Math.max(0, hs[j] - hs[j - 1]);
    return {
      id: t.id, name: t.name, from: t.w[0].name, to: t.w[t.w.length - 1].name, desc: t.desc, tour: !!t.tour, stich: !!t.stich,
      lengthKm: +(m.lengthKm).toFixed(2), maxH: Math.round(Math.max(...hs)), minH: Math.round(Math.min(...hs)), climb: Math.round(m.climb != null ? m.climb : up),
      waypoints: wps.map(({ off, ...x }) => x), structures: fixed.structures || [], c: encode(coords),
    };
  });
  const out = {
    source: "Strassen: swissTLM3D © swisstopo, Ausland © OpenStreetMap-Mitwirkende (ODbL) via Overture Maps; Höhen: swisstopo terrain.3d",
    generated: new Date().toISOString().slice(0, 10),
    format: "c = [dx, dy, dh]… delta-kodiert (1e-5 Grad, 0.1 m)",
    routes,
  };
  fs.writeFileSync(path.join(ROOT, "data", "tours.json"), JSON.stringify(out));
  console.log(`${routes.length} Strecken, ${(fs.statSync(path.join(ROOT, "data", "tours.json")).size / 1e6).toFixed(1)} MB`);
}

main();
