import { expect, it } from 'vitest';
import { parseCoords } from '../src/core/coords';

it.each([
  ['49.195, 16.608', 49.195, 16.608], ['49,195 16,608', 49.195, 16.608], ['49.195N, 16.608E', 49.195, 16.608], ['N 49.195 E 16.608', 49.195, 16.608], ['49.1950000N, 16.6080000E', 49.195, 16.608],
  ['49°11\'42"N, 16°36\'28.8"E', 49.195, 16.608], ['N 49° 11.7\' E 16° 36.48\'', 49.195, 16.608], ['49.195°N 16.608°E', 49.195, 16.608], ['33.9°S 18.4°E', -33.9, 18.4],
  ['geo:49.195,16.608?z=15', 49.195, 16.608], ['geo:0,0?q=49.195,16.608(Hrad)', 49.195, 16.608],
  ['https://mapy.com/cs/zakladni?x=16.6080&y=49.1950&z=15', 49.195, 16.608], ['https://mapy.cz/zakladni?source=coor&id=16.608,49.195&x=16.7&y=49.3&z=15', 49.195, 16.608],
  ['https://www.google.com/maps/place/X/@49.2,16.7,17z/data=!3m1!4b1!4m5!3m4!1s0!8m2!3d49.195!4d16.608', 49.195, 16.608], ['https://www.google.com/maps/@49.195,16.608,15z', 49.195, 16.608],
  ['https://maps.google.com/?q=49.195,16.608', 49.195, 16.608], ['https://maps.apple.com/?ll=49.195%2C16.608', 49.195, 16.608], ['https://www.openstreetmap.org/?mlat=49.195&mlon=16.608#map=15/49.2/16.7', 49.195, 16.608],
  ['https://www.openstreetmap.org/#map=15/49.195/16.608', 49.195, 16.608], ['https://example.org/Mep/#p=49.19500,16.60800', 49.195, 16.608],
])('%s', (t, lat, lon) => { const c = parseCoords(t)!; expect(c).not.toBeNull(); expect(c[0]).toBeCloseTo(lat, 5); expect(c[1]).toBeCloseTo(lon, 5); });
it.each(['Brno', 'Kobližná 12', '12 34', 'Náměstí 5, 602 00', '99.5, 200.1', 'https://mapy.com/s/abcd', '100 % pivo', ''])('není to místo: %s', (t) => expect(parseCoords(t)).toBeNull());
