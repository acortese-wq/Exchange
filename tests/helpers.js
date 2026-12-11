/* Synthetische Strecken für Tests: Punkte alle ~10 m als [lon, lat, h] */
const LAT0 = 46.5, LON0 = 9.8;
const mLat = 1 / 111195;
const mLon = 1 / (111195 * Math.cos((LAT0 * Math.PI) / 180));

/* Pfad aus Abschnitten {len, turnDeg, grade} (Länge in m, Gesamtdrehung, Steigung) */
function path(sections, step = 10) {
  let x = 0, y = 0, h = 1000, hd = 0; // hd = Richtung (0 = Nord)
  const pts = [[LON0, LAT0, h]];
  for (const sec of sections) {
    const n = Math.max(1, Math.round(sec.len / step));
    const dTurn = ((sec.turnDeg || 0) * Math.PI) / 180 / n;
    for (let i = 0; i < n; i++) {
      hd += dTurn;
      x += Math.sin(hd) * step;
      y += Math.cos(hd) * step;
      h += (sec.grade || 0) * step;
      pts.push([LON0 + x * mLon, LAT0 + y * mLat, h]);
    }
  }
  return pts;
}
module.exports = { path };
