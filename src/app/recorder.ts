import { climb, distance } from '../core/geo';
import { isGap } from '../core/gaps';
import { splitAt } from '../core/stats';
import { call } from './engine';
import { dbAll, dbDel, dbPut, uid } from './db';
import { askSensors, onFix, startGps } from './gps';
import { addItem } from './library';
import { type Fix, itemId, mode, panel, rec, type Recording, say } from './state';

/** Průběžně se ukládá, takže ani zabitá aplikace záznam neztratí. */
let unsaved = 0;
const persist = () => { if (rec.value) { unsaved = 0; void dbPut('rec', rec.value).catch(() => say('Záznam se nedaří ukládat, je plná paměť?')); } };

export function startRec() {
  startGps(); askSensors(); resumed = false;
  rec.value = { id: uid(), started: Date.now(), points: [], length: 0, up: 0, paused: false, moving: 0 };
  persist();
}
let resumed = false;
export function pauseRec() { if (rec.value) { resumed = rec.value.paused; rec.value = { ...rec.value, paused: !rec.value.paused }; persist(); } }

let ref: number | null = null;
onFix((f: Fix) => {
  const r = rec.value;
  if (!r || r.paused || f.acc > 40) return;
  const last = r.points[r.points.length - 1];
  const cut = resumed && !!last; // kde se člověk ocitl po pauze, na tom nezáleží
  if (resumed) { resumed = false; ref = null; }
  if (cut) { r.points.push({ c: [f.lon, f.lat, f.ele], t: f.time, cut }); if (f.ele !== null) ref = f.ele; rec.value = { ...r }; persist(); return; }
  const d = last ? distance(last.c[0], last.c[1], f.lon, f.lat) : 0, dt = last ? (f.time - last.t) / 1000 : 0;
  if (last && (d < Math.max(3, f.acc * 0.25) || dt <= 0 || d / dt > 90)) return; // stání a skoky GPS
  if (!last) ref = null;
  let up = r.up;
  if (f.ele !== null) { ref ??= f.ele; if (f.ele - ref > 4) { up += f.ele - ref; ref = f.ele; } else if (f.ele < ref - 4) ref = f.ele; }
  r.points.push({ c: [f.lon, f.lat, f.ele], t: f.time });
  rec.value = { ...r, length: r.length + d, up, moving: r.moving + (dt < 30 ? dt : Math.min(dt, d / 1.2)) };
  if (isGap(dt, d)) say(`Telefon ${Math.round(dt / 60)} min neposílal polohu. Chybějící úsek půjde po uložení doplnit podle mapy.`);
  if (++unsaved >= 8) persist();
});
document.addEventListener('visibilitychange', persist);

export const cuts = (r: Recording) => r.points.flatMap((p, i) => (p.cut && i ? [i] : []));

export async function stopRec() {
  const r = rec.value;
  rec.value = null;
  if (!r) return;
  if (r.points.length > 1) {
    // Výška z telefonu skáče o desítky metrů a v Česku ji Android hlásí asi o 45 m výš; výškový model ve stažené mapě je lepší.
    const ele = await call('elevations', { coords: r.points.map((p) => [p.c[0], p.c[1]]) }).catch(() => []);
    if (ele.length === r.points.length && ele.every((e) => e !== null)) { r.points.forEach((p, i) => { p.c[2] = ele[i]; }); r.up = climb(ele as number[]).up; }
    const it = await addItem({
      kind: 'track', name: `${{ car: 'Jízda', bike: 'Kolo', run: 'Běh', foot: 'Procházka' }[mode.value]} ${new Date(r.started).toLocaleDateString('cs', { day: 'numeric', month: 'numeric' })}`,
      mode: mode.value, coords: splitAt(r.points.map((p) => p.c), cuts(r)).filter((s) => s.length), times: r.points.map((p) => p.t), length: r.length, up: Math.round(r.up), duration: r.moving, created: r.started,
    });
    itemId.value = it.id; panel.value = 'item'; // rovnou statistiky
    say('Záznam uložen');
  } else say('Záznam byl prázdný, nic se neuložilo');
  await dbDel('rec', r.id);
}

export async function restoreRec() {
  const [r] = (await dbAll<Recording>('rec')).sort((a, b) => b.started - a.started);
  if (!r) return;
  rec.value = { ...r, paused: true };
  say('Obnoven rozdělaný záznam – je pozastavený');
}
