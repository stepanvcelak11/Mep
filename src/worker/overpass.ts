import { type BBox, bboxArea } from '../core/geo';
import type { FetchTerrarium } from '../core/dem';

/** Dotaz na Overpass: jen to, co aplikace opravdu kreslí nebo používá. `lean` = bez krajiny a domů, ty už jsou odjinud. */
export function overpassQuery(b: BBox, lean = false): string {
  const box = `${b[1].toFixed(5)},${b[0].toFixed(5)},${b[3].toFixed(5)},${b[2].toFixed(5)}`;
  // Server podle přídělu rozhoduje, koho při náporu odmítne, takže nežádat víc, než je potřeba.
  const big = bboxArea(b) > 0.03;
  const land = lean ? '' : `
way[railway~"^(rail|tram|light_rail|narrow_gauge)$"];way[waterway~"^(river|canal|stream)$"];
way[natural~"^(coastline|water|wood|grassland|scrub|heath|bare_rock|scree|wetland)$"];
way[landuse~"^(forest|meadow|grass|orchard|vineyard|cemetery|recreation_ground|residential|industrial|commercial|retail|quarry|reservoir|basin)$"];
way[leisure~"^(park|garden|pitch|golf_course)$"];
relation[type=multipolygon][~"^(natural|landuse|leisure)$"~"^(water|wood|forest|residential|park|reservoir|meadow)$"];`;
  return `[out:json][timeout:${big ? 150 : 60}][maxsize:${big ? 768 : 256}000000][bbox:${box}];
(way[highway];way[route=ferry];${land}
way[amenity~"^(parking|fuel|hospital)$"];way[historic~"^(castle|ruins)$"];
way[shop~"^(supermarket|convenience|bicycle)$"];way[amenity~"^(restaurant|cafe|pub|fast_food|pharmacy)$"];);
(._;>;);out body qt;
(relation[route~"^(hiking|foot|bicycle)$"];relation[type=restriction];);out body qt;
(node[place];node[amenity~"^(drinking_water|bench|shelter|toilets|fuel|charging_station|hospital|pharmacy|restaurant|cafe|pub|fast_food|bar|biergarten|ice_cream|atm|bicycle_repair_station)$"];
node[shop~"^(supermarket|convenience|bakery|bicycle)$"];node[natural~"^(peak|spring)$"];node[tourism~"^(viewpoint|alpine_hut|wilderness_hut)$"];node[historic~"^(castle|ruins)$"];
node[railway~"^(station|halt|tram_stop)$"];node[highway=bus_stop];node["addr:housenumber"];);out body qt;${lean ? '' : '\nway[building][building!=no];out skel geom qt;'}`;
}

const SERVERS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];

/** Veřejné servery bývají krátce přetížené; střídat je a mezi pokusy chvíli počkat. */
export async function fetchOverpass(b: BBox, onBytes: (n: number) => void, onWait: (s: number) => void = () => {}, lean = false): Promise<unknown> {
  let last = '';
  for (let i = 0; i < 6; i++) {
    const url = SERVERS[i % SERVERS.length];
    if (i && i % SERVERS.length === 0) { const s = i * 8; onWait(s); await new Promise((r) => setTimeout(r, s * 1000)); }
    try {
      const r = await fetch(url, { method: 'POST', body: new URLSearchParams({ data: overpassQuery(b, lean) }), signal: AbortSignal.timeout(240000) });
      if (!r.ok) {
        last = r.status === 429 || r.status >= 502 ? 'Server OSM je přetížený, zkus to za pár minut.' : `Server OSM odpověděl ${r.status}.`;
        console.info(`Overpass ${new URL(url).host}: ${r.status}`);
        if (r.status === 400) break; // chybný dotaz opakování nespraví
        continue;
      }
      const reader = r.body!.getReader(), parts: BlobPart[] = []; let n = 0;
      for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value as Uint8Array<ArrayBuffer>); n += value.length; onBytes(n); }
      const json = JSON.parse(await new Blob(parts).text()) as { remark?: string; elements: unknown[] };
      // Přetečení času nebo paměti server hlásí uvnitř jinak platné odpovědi.
      if (json.remark && /error/i.test(json.remark)) { last = 'Oblast je na server OSM moc velká, zkus menší čtverec.'; console.info(json.remark); continue; }
      return json;
    } catch (e) {
      last = e instanceof SyntaxError ? 'Server OSM poslal neúplná data.' : 'Server OSM není dostupný. Jsi online?';
      console.info(`Overpass ${new URL(url).host}: ${(e as Error).message}`);
      if (typeof navigator !== 'undefined' && navigator.onLine === false) break;
    }
  }
  throw new Error(last);
}

export const fetchTerrarium: FetchTerrarium | null = typeof OffscreenCanvas === 'undefined' ? null : async (z, x, y) => {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`);
      if (r.status === 404) return null;
      if (!r.ok) continue;
      const bmp = await createImageBitmap(await r.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
      const c = new OffscreenCanvas(256, 256).getContext('2d', { willReadFrequently: true })!;
      c.drawImage(bmp, 0, 0); bmp.close();
      return { data: c.getImageData(0, 0, 256, 256).data, channels: 4 };
    } catch { /* zkusit znovu */ }
  }
  throw new Error('Nepodařilo se stáhnout výškový model.');
};
