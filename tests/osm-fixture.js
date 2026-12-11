/* Testhilfe: baut aus data/network.json eine Antwort im Format der Overpass-API (out body geom),
   damit der Weltweit-Modus ohne Internet geprüft werden kann. */
const P = require("../js/router.js");
const net = new P.Network(require("../data/network.json"));
const HW = ["motorway", "primary", "secondary", "tertiary"];

module.exports = function overpassFixture(bbox) {
  const [w, s, e, n] = bbox;
  const inBox = (x, y) => x > w && x < e && y > s && y < n;
  const elements = [];
  let mid = 9e9;
  for (let i = 0; i < net.edgeCount; i++) {
    const pts = net.edgeCoords(i);
    if (!pts.every(([x, y]) => inBox(x, y))) continue;
    const ids = pts.map((_, k) => (k === 0 ? net.ea[i] + 1 : k === pts.length - 1 ? net.eb[i] + 1 : ++mid));
    const tags = { highway: HW[net.ecls[i]] };
    const nm = net.names[net.ename[i]];
    if (nm) tags.name = nm;
    if (net.egravel[i]) tags.surface = "gravel";
    elements.push({ type: "way", id: i + 1, nodes: ids, geometry: pts.map(([lon, lat]) => ({ lat, lon })), tags });
  }
  elements.push({ type: "node", id: 1, lat: 46.7524, lon: 9.9475, tags: { mountain_pass: "yes", name: "Flüelapass", ele: "2383" } });
  return { version: 0.6, elements };
};
