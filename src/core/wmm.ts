/**
 * Magnetická deklinace podle World Magnetic Model 2025 (NOAA/NCEI, platí 2025–2030).
 * Kompas míří k magnetickému severu, mapa k zeměpisnému; po Evropě je mezi nimi
 * −3° až +15°. Převzato z QTRIGu (js/zeme-svet.js, js/wmm2025-koef.js).
 */
const EPOCH = 2025, N = 12;
/** g,h,dg,dh pro n = 1…12, m = 0…n (nT, nT/rok). */
const COEF = `
  -29351.8,0,12,0; -1410.8,4545.4,9.7,-21.5; -2556.6,0,-11.6,0; 2951.1,-3133.6,-5.2,-27.7; 1649.3,-815.1,-8,-12.1; 1361,0,-1.3,0;
  -2404.1,-56.6,-4.2,4; 1243.8,237.5,0.4,-0.3; 453.6,-549.5,-15.6,-4.1; 895,0,-1.6,0; 799.5,278.6,-2.4,-1.1; 55.7,-133.9,-6,4.1;
  -281.1,212,5.6,1.6; 12.1,-375.6,-7,-4.4; -233.2,0,0.6,0; 368.9,45.4,1.4,-0.5; 187.2,220.2,0,2.2; -138.7,-122.9,0.6,0.4;
  -142,43,2.2,1.7; 20.9,106.1,0.9,1.9; 64.4,0,-0.2,0; 63.8,-18.4,-0.4,0.3; 76.9,16.8,0.9,-1.6; -115.7,48.8,1.2,-0.4;
  -40.9,-59.8,-0.9,0.9; 14.9,10.9,0.3,0.7; -60.7,72.7,0.9,0.9; 79.5,0,0,0; -77,-48.9,-0.1,0.6; -8.8,-14.4,-0.1,0.5;
  59.3,-1,0.5,-0.8; 15.8,23.4,-0.1,0; 2.5,-7.4,-0.8,-1; -11.1,-25.1,-0.8,0.6; 14.2,-2.3,0.8,-0.2; 23.2,0,-0.1,0;
  10.8,7.1,0.2,-0.2; -17.5,-12.6,0,0.5; 2,11.4,0.5,-0.4; -21.7,-9.7,-0.1,0.4; 16.9,12.7,0.3,-0.5; 15,0.7,0.2,-0.6;
  -16.8,-5.2,0,0.3; 0.9,3.9,0.2,0.2; 4.6,0,0,0; 7.8,-24.8,-0.1,-0.3; 3,12.2,0.1,0.3; -0.2,8.3,0.3,-0.3;
  -2.5,-3.3,-0.3,0.3; -13.1,-5.2,0,0.2; 2.4,7.2,0.3,-0.1; 8.6,-0.6,-0.1,-0.2; -8.7,0.8,0.1,0.4; -12.9,10,-0.1,0.1;
  -1.3,0,0.1,0; -6.4,3.3,0,0; 0.2,0,0.1,0; 2,2.4,0.1,-0.2; -1,5.3,0,0.1; -0.6,-9.1,-0.3,-0.1;
  -0.9,0.4,0,0.1; 1.5,-4.2,-0.1,0; 0.9,-3.8,-0.1,-0.1; -2.7,0.9,0,0.2; -3.9,-9.1,0,0; 2.9,0,0,0;
  -1.5,0,0,0; -2.5,2.9,0,0.1; 2.4,-0.6,0,0; -0.6,0.2,0,0.1; -0.1,0.5,-0.1,0; -0.6,-0.3,0,0;
  -0.1,-1.2,0,0.1; 1.1,-1.7,-0.1,0; -1,-2.9,-0.1,0; -0.2,-1.8,-0.1,0; 2.6,-2.3,-0.1,0; -2,0,0,0;
  -0.2,-1.3,0,0; 0.3,0.7,0,0; 1.2,1,0,-0.1; -1.3,-1.4,0,0.1; 0.6,0,0,0; 0.6,0.6,0.1,0;
  0.5,-0.1,0,0; -0.1,0.8,0,0; -0.4,0.1,0,0; -0.2,-1,-0.1,0; -1.3,0.1,0,0; -0.7,0.2,-0.1,-0.1;`;

const F: number[] = [1];
for (let i = 1; i <= 2 * N; i++) F[i] = F[i - 1] * i;
let table: number[][][] | null = null;
function coefs() {
  if (table) return table;
  const rows = COEF.split(';').map((r) => r.trim()).filter(Boolean).map((r) => r.split(',').map(Number));
  table = [[]];
  for (let n = 1, i = 0; n <= N; n++) { table[n] = []; for (let m = 0; m <= n; m++) table[n][m] = rows[i++]; }
  return table;
}

export function declination(lon: number, lat: number, date = new Date()): number {
  const W = coefs(), R = Math.PI / 180, dt = date.getUTCFullYear() + date.getUTCMonth() / 12 + (date.getUTCDate() - 1) / 372 - EPOCH;
  const phi = lat * R, la = lon * R, a = 6378.137, f = 1 / 298.257223563, e2 = f * (2 - f);
  const rc = a / Math.sqrt(1 - e2 * Math.sin(phi) ** 2), p = rc * Math.cos(phi), z = rc * (1 - e2) * Math.sin(phi);
  const r = Math.hypot(p, z), geo = Math.asin(z / r), x = Math.sin(geo), s = Math.max(1e-9, Math.cos(geo));
  // Legendreovy funkce s navazujícími rekurencemi, normování podle Schmidta.
  const P: number[][] = Array.from({ length: N + 1 }, () => []);
  P[0][0] = 1;
  for (let m = 0; m <= N; m++) {
    if (m) P[m][m] = (2 * m - 1) * s * P[m - 1][m - 1];
    if (m < N) P[m + 1][m] = (2 * m + 1) * x * P[m][m];
    for (let n = m + 2; n <= N; n++) P[n][m] = ((2 * n - 1) * x * P[n - 1][m] - (n + m - 1) * P[n - 2][m]) / (n - m);
  }
  let X = 0, Y = 0, Z = 0, q = (6371.2 / r) ** 2;
  for (let n = 1; n <= N; n++) {
    q *= 6371.2 / r;
    for (let m = 0; m <= n; m++) {
      const [g0, h0, dg, dh] = W[n][m], g = g0 + dt * dg, h = h0 + dt * dh, S = Math.sqrt(((m ? 2 : 1) * F[n - m]) / F[n + m]);
      const c = Math.cos(m * la), d = Math.sin(m * la), leg = S * P[n][m];
      const der = (-S * (n * x * P[n][m] - (n + m) * (n > m ? P[n - 1][m] : 0))) / s;
      X -= q * (g * c + h * d) * der; Y += (q * m * (g * d - h * c) * leg) / s; Z -= (n + 1) * q * (g * c + h * d) * leg;
    }
  }
  const diff = geo - phi;
  return Math.atan2(Y, X * Math.cos(diff) - Z * Math.sin(diff)) / R;
}
