/** Doplní do seznamu míst města světa od 15 tisíc obyvatel: tools/world-places.ts <cities.pbf z balíčku all-the-cities> (data GeoNames, CC BY 4.0) */
import { readFileSync, writeFileSync } from 'node:fs';
import { PbfReader } from 'pbf';
import { encodePlaces, type PlaceRow, readPlaces } from '../src/core/places';

/** České názvy, které se od místních liší. */
const CS: Record<string, string> = {
  Tokyo: 'Tokio', Kyoto: 'Kjóto', Osaka: 'Ósaka', Sapporo: 'Sapporo', Hiroshima: 'Hirošima', Nagasaki: 'Nagasaki', Yokohama: 'Jokohama', Beijing: 'Peking', Shanghai: 'Šanghaj', Guangzhou: 'Kanton', Seoul: 'Soul', Pyongyang: 'Pchjongjang', Taipei: 'Tchaj-pej', 'Hong Kong': 'Hongkong', Singapore: 'Singapur',
  'New York City': 'New York', Washington: 'Washington', 'Mexico City': 'Ciudad de México', Havana: 'Havana', Cairo: 'Káhira', Alexandria: 'Alexandrie', Tunis: 'Tunis', Tripoli: 'Tripolis', Algiers: 'Alžír', Marrakesh: 'Marrákeš', Casablanca: 'Casablanca', Fes: 'Fes', Khartoum: 'Chartúm', 'Addis Ababa': 'Addis Abeba', 'Cape Town': 'Kapské Město', Johannesburg: 'Johannesburg',
  Delhi: 'Dillí', 'New Delhi': 'Nové Dillí', Mumbai: 'Bombaj', Kolkata: 'Kalkata', Chennai: 'Madras', Bengaluru: 'Bangalore', Dhaka: 'Dháka', Kathmandu: 'Káthmándú', Karachi: 'Karáčí', Lahore: 'Láhaur', Kabul: 'Kábul', Tehran: 'Teherán', Isfahan: 'Isfahán', Shiraz: 'Šíráz', Baghdad: 'Bagdád', Basrah: 'Basra', Riyadh: 'Rijád', Jeddah: 'Džidda', Mecca: 'Mekka', Medina: 'Medina', Dubai: 'Dubaj', 'Abu Dhabi': 'Abú Zabí', Doha: 'Dauhá', Muscat: 'Maskat', Sanaa: 'Saná', Amman: 'Ammán', Beirut: 'Bejrút', Damascus: 'Damašek', Aleppo: 'Halab', Jerusalem: 'Jeruzalém', 'Tel Aviv': 'Tel Aviv',
  'Ho Chi Minh City': 'Ho Či Minovo Město', Hanoi: 'Hanoj', 'Phnom Penh': 'Phnompenh', Rangoon: 'Rangún', Yangon: 'Rangún', Jakarta: 'Jakarta', Ulaanbaatar: 'Ulánbátar', Tashkent: 'Taškent', Samarkand: 'Samarkand', Bukhara: 'Buchara', Bishkek: 'Biškek', Dushanbe: 'Dušanbe', Ashgabat: 'Ašchabad', Almaty: 'Almaty', Yerevan: 'Jerevan', Tbilisi: 'Tbilisi', Baku: 'Baku', Yekaterinburg: 'Jekatěrinburg', Novosibirsk: 'Novosibirsk', Vladivostok: 'Vladivostok', Irkutsk: 'Irkutsk', 'Buenos Aires': 'Buenos Aires', 'Rio de Janeiro': 'Rio de Janeiro',
};
const file = new URL('../src/core/places.txt', import.meta.url), rows = readPlaces(readFileSync(file, 'utf8'));
const near = new Set(rows.flatMap((r) => { const x = Math.round(r.lon * 10), y = Math.round(r.lat * 10); return r.kind === 'village' ? [] : [-1, 0, 1].flatMap((a) => [-1, 0, 1].map((b) => `${x + a},${y + b}`)); }));
const pbf = new PbfReader(readFileSync(process.argv[2])), before = rows.length;
let lat = 0, lon = 0;
while (pbf.pos < pbf.length) {
  const c = { name: '', code: '', pop: 0, lon: 0, lat: 0 };
  pbf.readMessage((tag: number, o: typeof c, p: PbfReader) => { if (tag === 2) o.name = p.readString(); else if (tag === 7) o.code = p.readString(); else if (tag === 9) o.pop = p.readVarint(); else if (tag === 10) o.lon = (lon += p.readSVarint()) / 1e5; else if (tag === 11) o.lat = (lat += p.readSVarint()) / 1e5; }, c);
  // PPLX = městská čtvrť; co už v seznamu je, nechat podle OSM.
  if (c.pop < 15000 || c.code === 'PPLX' || near.has(`${Math.round(c.lon * 10)},${Math.round(c.lat * 10)}`)) continue;
  const cs = c.pop > 100000 ? CS[c.name] : undefined;
  rows.push({ kind: c.pop >= 200000 ? 'city' : 'town', name: cs ?? c.name, lon: c.lon, lat: c.lat, ...(cs && cs !== c.name ? { local: c.name } : {}) } as PlaceRow);
}
const text = encodePlaces(rows);
writeFileSync(file, text);
console.log(`places.txt: ${before} + ${rows.length - before} míst, ${(text.length / 1024).toFixed(0)} kB`);
