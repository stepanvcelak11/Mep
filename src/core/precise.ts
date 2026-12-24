/**
 * Zpřesnění polohy z telefonu. Jádro pochází z QTRIGu (hlídač skoků podle kroků,
 * medián + MAD, váhy podle přesnosti a ustálení, efektivní počet měření, oprava
 * z mapy); pro pohyb je přidaný Kalmanův filtr s rychlostí z Dopplera.
 *
 *   fix → posun z mapy → je to skok? → stojím: robustní průměr
 *                                    → jdu/jedu: Kalman (poloha + rychlost)
 */
export interface RawFix { lon: number; lat: number; acc: number; speed: number | null; heading: number | null; ele: number | null; time: number }
export interface PreciseFix extends RawFix { how: 'move' | 'average' | 'steps'; n: number }

const D = Math.PI / 180;
/** Metry na stupeň podle poloměrů křivosti elipsoidu WGS84. */
export function metersPerDeg(lat: number): [number, number] {
  const a = 6378137, e2 = 0.00669437999014, s = Math.sin(lat * D), w2 = 1 - e2 * s * s, w = Math.sqrt(w2);
  return [(a / w) * Math.cos(lat * D) * D, ((a * (1 - e2)) / (w2 * w)) * D];
}
const median = (v: number[]) => { const a = [...v].sort((p, q) => p - q), m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };

/**
 * Kolik měření je opravdu nezávislých. Sekundové fixy mají skoro stejnou chybu,
 * takže 100 měření není 10× lepší než jedno.
 */
export function effectiveN(xs: number[], ys: number[], ts: number[], tau = 30): number {
  const n = xs.length;
  if (n < 2) return 1;
  let num = 0, den = 0;
  for (let i = 0; i < n; i++) { den += xs[i] ** 2 + ys[i] ** 2; if (i < n - 1) num += xs[i] * xs[i + 1] + ys[i] * ys[i + 1]; }
  const rho = den > 0 ? Math.max(0, Math.min(0.98, num / den)) : 0;
  return Math.max(1, Math.min(n, (n * (1 - rho)) / (1 + rho), 1 + (ts[n - 1] - ts[0]) / 1000 / tau));
}

export interface Sample { x: number; y: number; acc: number; t: number }
/** Medián → ořez hrubých chyb (MAD) → průměr vážený 1/acc² a ustálením. */
export function robustMean(all: Sample[]): { x: number; y: number; acc: number; n: number } {
  let use = all, cx = median(use.map((p) => p.x)), cy = median(use.map((p) => p.y));
  for (let i = 0; i < 3 && use.length >= 5; i++) {
    const r = use.map((p) => Math.hypot(p.x - cx, p.y - cy)), limit = Math.max(3 * 1.4826 * median(r), 1.5), ok = use.filter((_, k) => r[k] <= limit);
    if (ok.length < 3 || ok.length === use.length) break;
    use = ok; cx = median(use.map((p) => p.x)); cy = median(use.map((p) => p.y));
  }
  // První vteřiny po zastavení jsou nejhorší (doznívá pohyb), váha roste během minuty.
  const t0 = use[0].t, w = use.map((p) => (0.25 + 0.75 * Math.min(1, (p.t - t0) / 60000)) / Math.max(p.acc, 1) ** 2), sw = w.reduce((a, b) => a + b, 0);
  const x = use.reduce((a, p, i) => a + p.x * w[i], 0) / sw, y = use.reduce((a, p, i) => a + p.y * w[i], 0) / sw;
  const rx = use.map((p) => p.x - x), ry = use.map((p) => p.y - y);
  const sigma = Math.sqrt(rx.reduce((a, v, i) => a + v * v + ry[i] ** 2, 0) / Math.max(1, use.length - 2));
  // Odrazy a atmosféru průměr neodstraní: pod zlomek hlášené přesnosti se nesmí slibovat.
  const best = Math.min(...use.map((p) => p.acc)), long = Math.min(1, (use[use.length - 1].t - t0) / 900000);
  return { x, y, n: use.length, acc: Math.max(sigma / Math.sqrt(effectiveN(rx, ry, use.map((p) => p.t))), best * (0.6 - 0.3 * long), 0.5) };
}

const STEP = 0.75, MAX_REJECTED = 4, MAX_REJECT_MS = 9000;
/** Oprava z mapy vyprší: chyba GPS se s časem a místem mění. */
export const FIX_MS = 10 * 60000, FIX_M = 100;

export class Precise {
  private o: { lon: number; lat: number; kx: number; ky: number } | null = null;
  // Kalman: poloha a rychlost v metrech, stejná kovariance pro obě osy.
  private x = 0; private y = 0; private vx = 0; private vy = 0; private pp = 0; private pv = 0; private vv = 0; private t = 0;
  private good: { x: number; y: number; acc: number; t: number } | null = null;
  private samples: Sample[] = [];
  private rejected = 0; private rejectedAt = 0; private trustUntil = 0;
  private steps = 0; private sx = 0; private sy = 0; private lastStep = 0; private motionAt = -1e9;
  private shift: { x: number; y: number; lon: number; lat: number; until: number } | null = null;
  private last: RawFix | null = null;

  /** Akcelerometr žije (volá se s každým měřením). */
  motion(time: number) { this.motionAt = time; }
  step(heading: number | null, time: number) {
    this.motionAt = this.lastStep = time; this.steps++;
    if (heading !== null) { this.sx += STEP * Math.sin(heading * D); this.sy += STEP * Math.cos(heading * D); }
  }
  reset() { this.o = null; this.good = null; this.samples = []; this.rejected = 0; this.trustUntil = 0; this.clearSteps(); }

  /** „Stojím tady“: rozdíl proti GPS se 10 minut nebo 100 m přičítá ke každé poloze. */
  correct(lon: number, lat: number): boolean {
    if (!this.last) return false;
    const [kx, ky] = metersPerDeg(lat), avg = this.samples.length >= 3 && this.o ? this.toLonLat(...((m) => [m.x, m.y] as const)(robustMean(this.samples))) : [this.last.lon, this.last.lat];
    const had = this.active(this.last) ? this.shift! : null;
    // Průměr už v sobě starý posun má, surový fix ne.
    const inAvg = this.samples.length >= 3 && had ? had : { x: 0, y: 0 };
    const x = (lon - avg[0]) * kx + inAvg.x, y = (lat - avg[1]) * ky + inAvg.y;
    if (Math.hypot(x, y) > 60) return false;
    this.reset();
    this.shift = { x, y, lon, lat, until: this.last.time + FIX_MS };
    return true;
  }
  clearCorrection() { this.shift = null; this.reset(); }
  get corrected() { return !!this.last && this.active(this.last); }

  private active(f: RawFix) {
    const s = this.shift;
    if (!s) return false;
    const [kx, ky] = metersPerDeg(f.lat);
    return f.time < s.until && Math.hypot((f.lon - s.lon) * kx, (f.lat - s.lat) * ky) < FIX_M;
  }
  private toLonLat(x: number, y: number): [number, number] { const o = this.o!; return [o.lon + x / o.kx, o.lat + y / o.ky]; }
  private clearSteps() { this.steps = 0; this.sx = 0; this.sy = 0; }
  private seed(x: number, y: number, acc: number, t: number) { this.x = x; this.y = y; this.vx = this.vy = 0; this.pp = (acc / 1.5) ** 2; this.pv = 0; this.vv = 4; this.t = t; }

  private predict(t: number, q: number) {
    const dt = Math.max(0, (t - this.t) / 1000);
    this.x += this.vx * dt; this.y += this.vy * dt;
    this.pp += 2 * dt * this.pv + dt * dt * this.vv + (q * dt ** 3) / 3; this.pv += dt * this.vv + (q * dt * dt) / 2; this.vv += q * dt;
    this.t = t;
  }
  private updatePos(mx: number, my: number, r: number) {
    const s = this.pp + r, kp = this.pp / s, kv = this.pv / s, dx = mx - this.x, dy = my - this.y;
    this.x += kp * dx; this.y += kp * dy; this.vx += kv * dx; this.vy += kv * dy;
    this.vv -= kv * this.pv; this.pv *= 1 - kp; this.pp *= 1 - kp;
  }
  private updateVel(mx: number, my: number, r: number) {
    const s = this.vv + r, kp = this.pv / s, kv = this.vv / s, dx = mx - this.vx, dy = my - this.vy;
    this.x += kp * dx; this.y += kp * dy; this.vx += kv * dx; this.vy += kv * dy;
    this.pp -= kp * this.pv; this.pv *= 1 - kv; this.vv *= 1 - kv;
  }

  /** Vrací zpřesněnou polohu, nebo null, když je lepší nechat minulou (hrubá síťová poloha). */
  fix(raw: RawFix, vehicle: boolean): PreciseFix | null {
    const f = raw, acc = f.acc > 0 ? f.acc : 10, t = f.time, speed = f.speed !== null && f.speed >= 0 ? f.speed : null;
    this.last = f;
    // Poloha z Wi-Fi/BTS mezi dobrými fixy ze satelitů jen rozhodí mapu.
    if (acc > 50 && this.good && this.good.acc < 25 && t - this.good.t < 10000) return null;
    if (this.o && Math.hypot((f.lon - this.o.lon) * this.o.kx, (f.lat - this.o.lat) * this.o.ky) > 5000) this.rebase(f);
    const [kx, ky] = metersPerDeg(f.lat);
    const o = (this.o ??= { lon: f.lon, lat: f.lat, kx, ky }), off = this.active(f) ? this.shift! : { x: 0, y: 0 };
    const mx = (f.lon - o.lon) * o.kx + off.x, my = (f.lat - o.lat) * o.ky + off.y, r = (Math.max(acc, 3) / 1.5) ** 2;

    const g = this.good, alive = t - this.motionAt < 5000;
    if (!g || t - this.t > 15000) { this.samples = []; this.seed(mx, my, acc, t); return this.accept(f, mx, my, acc, speed, vehicle, alive); }

    const pace = speed ?? Math.hypot(this.vx, this.vy);
    this.predict(t, pace < 2.5 ? 0.5 : pace < 9 ? 2 : 6);
    // Skok: dál, než jsem stihl dojít po krocích, nebo mimo možnosti filtru.
    const walking = alive && !vehicle && (speed === null || speed <= 2.5), walked = this.steps * STEP;
    const d = Math.hypot(mx - this.x, my - this.y);
    const jump = walking ? Math.hypot(mx - g.x, my - g.y) > 3 + 1.4 * walked + 0.8 * Math.min(acc, 25) + (speed ?? 0) * 1.5 * ((t - g.t) / 1000)
      : d > Math.max(12, 2.5 * acc) && (d * d) / (this.pp + r) > 16;
    const clearlyBetter = acc < 6 && acc < 0.5 * g.acc;
    if (jump && !clearlyBetter && t > this.trustUntil) {
      if (!this.rejected) this.rejectedAt = t;
      if (++this.rejected <= MAX_REJECTED && t - this.rejectedAt <= MAX_REJECT_MS) {
        // Místo skoku dopočet: pěšky z kroků a kompasu, jinak setrvačnost filtru.
        let how: PreciseFix['how'] = 'move';
        if (walking) {
          const nx = g.x + this.sx, ny = g.y + this.sy, na = g.acc + 0.1 * walked;
          this.good = { x: nx, y: ny, acc: na, t }; this.seed(nx, ny, na, t); this.clearSteps(); how = 'steps';
        }
        const [lon, lat] = this.toLonLat(this.x, this.y);
        return { ...f, lon, lat, acc: Math.max(g.acc, 1.5 * Math.sqrt(this.pp)), heading: null, speed: walking ? (walked ? 1.2 : 0) : f.speed, how, n: 0 };
      }
      // Drží se to – GPS má pravdu. Chvíli nehlídat, ať poloha nepopojíždí skokem (třeba v tramvaji).
      this.trustUntil = t + 30000; this.samples = []; this.seed(mx, my, acc, t);
    } else if (jump) { this.samples = []; this.seed(mx, my, acc, t); } else this.updatePos(mx, my, r);
    return this.accept(f, mx, my, acc, speed, vehicle, alive);
  }

  private accept(f: RawFix, mx: number, my: number, acc: number, speed: number | null, vehicle: boolean, alive: boolean): PreciseFix {
    const t = f.time, course = f.heading !== null && Number.isFinite(f.heading) ? f.heading : null;
    this.good = { x: mx, y: my, acc, t }; this.rejected = 0; this.clearSteps();
    const quiet = !alive || t - this.lastStep > 2500;
    const still = speed !== null ? speed < 0.5 && quiet : alive && quiet && !vehicle;
    if (still) {
      if (acc <= 25 || !this.samples.length) this.samples.push({ x: mx, y: my, acc, t });
      if (this.samples.length > 300) this.samples.shift();
      let m = robustMean(this.samples);
      // Pojistka pro pomalý pohyb, který telefon hlásí jako nulu: poslední měření ujela od průměru.
      const tail = this.samples.slice(-4), dx = tail.reduce((a, p) => a + p.x, 0) / tail.length - m.x, dy = tail.reduce((a, p) => a + p.y, 0) / tail.length - m.y;
      if (this.samples.length > 6 && Math.hypot(dx, dy) > Math.max(6, 1.5 * acc)) { this.samples = tail; m = robustMean(tail); }
      if (this.samples.length >= 3) {
        this.seed(m.x, m.y, acc, t);
        const [lon, lat] = this.toLonLat(m.x, m.y);
        return { ...f, lon, lat, acc: m.acc, speed: 0, heading: null, how: 'average', n: m.n };
      }
      this.updateVel(0, 0, 0.25);
    } else {
      this.samples = [];
      if (speed !== null && course !== null) this.updateVel(speed * Math.sin(course * D), speed * Math.cos(course * D), (0.4 + 0.08 * speed) ** 2);
    }
    const v = Math.hypot(this.vx, this.vy), [lon, lat] = this.toLonLat(this.x, this.y);
    const dir = v > 0.7 ? (Math.atan2(this.vx, this.vy) / D + 360) % 360 : null;
    return { ...f, lon, lat, acc: Math.max(1.5 * Math.sqrt(this.pp), 0.6 * acc), speed: speed ?? (v > 0.5 ? v : 0), heading: still ? null : (dir ?? course), how: 'move', n: 0 };
  }

  /** Rovina platí pár kilometrů; dál se počátek přesune k uživateli. */
  private rebase(f: RawFix) {
    const o = this.o!, [kx, ky] = metersPerDeg(f.lat), dx = (f.lon - o.lon) * o.kx, dy = (f.lat - o.lat) * o.ky;
    this.o = { lon: f.lon, lat: f.lat, kx, ky }; this.x -= dx; this.y -= dy; this.samples = [];
    if (this.good) { this.good.x -= dx; this.good.y -= dy; }
  }
}

/** Detekce kroku z velikosti zrychlení (včetně tíhy), stejné prahy jako QTRIG. */
export function stepDetector() {
  let avg = 9.81, last = -1e9;
  return (x: number, y: number, z: number, time: number): boolean => {
    const m = Math.hypot(x, y, z);
    avg = avg * 0.95 + m * 0.05;
    if (m - avg <= 1.15 || time - last <= 350) return false;
    last = time; return true;
  };
}

/** Azimut, kam telefon míří, z úhlů W3C. Funguje naležato i při držení před sebou. */
export function compassFrom(alpha: number, beta: number, gamma: number, screen = 0): number {
  const [sa, ca, sb, cb, sg, cg] = [Math.sin(alpha * D), Math.cos(alpha * D), Math.sin(beta * D), Math.cos(beta * D), Math.sin(gamma * D), Math.cos(gamma * D)];
  // Horní hrana telefonu + směr zadního fotoaparátu, obojí promítnuté do roviny.
  const e = -sa * cb - ca * sg - sa * sb * cg, n = ca * cb - sa * sg + ca * sb * cg;
  return (Math.atan2(e, n) / D + screen + 720) % 360;
}
