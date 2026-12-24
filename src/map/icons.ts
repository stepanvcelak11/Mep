import type { Map as GlMap } from 'maplibre-gl';

/** Jednobarevné piktogramy 24×24 (tahy), společné pro mapu i rozhraní. */
export const GLYPH: Record<string, string> = {
  water: 'M12 3c3.5 4.6 5.5 7.6 5.5 10.4a5.5 5.5 0 0 1-11 0C6.5 10.6 8.5 7.6 12 3z',
  spring: 'M12 3v8M12 11c3 0 4 2 4 4M12 11c-3 0-4 2-4 4M4 20c2.7-2 5.3 2 8 0s5.3 2 8 0',
  bench: 'M4 8h16M4 12h16M6 12v7M18 12v7',
  shelter: 'M3 11l9-6 9 6M6 10v9M18 10v9',
  toilets: 'M8 6.5v-.01M16 6.5v-.01M8 10v9M16 10v9M5 14l3-4 3 4M13.5 15h5L16 10z',
  viewpoint: 'M2.5 12S6 6 12 6s9.5 6 9.5 6S18 18 12 18s-9.5-6-9.5-6zM12 9.5a2.5 2.5 0 1 0 .01 0',
  peak: 'M3 19L12 5l9 14z',
  fuel: 'M5 20V5h8v15M4 20h10M5 11h8M13 9h3l2 2v6a1.5 1.5 0 0 0 3 0V9l-3-3',
  charging: 'M13 3L6 13h5l-1 8 7-11h-5z',
  parking: 'M8 20V4h5a4.5 4.5 0 0 1 0 9H8',
  stop: 'M6 4h12v12H6zM6 11h12M9 16v3M15 16v3',
  station: 'M6 4h12v12H6zM6 10h12M12 4v6M8 16l-2 4M16 16l2 4',
  hospital: 'M12 5v14M5 12h14',
  pharmacy: 'M12 5v14M5 12h14',
  castle: 'M5 20V7h3v3h2.5V7h3v3H16V7h3v13zM10.5 20v-4h3v4',
};

export const POI_COLOR: Record<string, string> = {
  water: '#1b77b8', spring: '#1b77b8', bench: '#8a6a3f', shelter: '#7a5230', toilets: '#5a5f66', viewpoint: '#6b4fa0', peak: '#6b4a2b',
  fuel: '#b3541e', charging: '#2c8a4a', parking: '#2f62b5', stop: '#0f6fa8', station: '#0f4f7a', hospital: '#c62f2f', pharmacy: '#2c8a4a', castle: '#7a5230',
};

const RATIO = 3;

function canvas(size: number) {
  const c = document.createElement('canvas'); c.width = c.height = size * RATIO;
  const x = c.getContext('2d')!; x.scale(RATIO, RATIO);
  return { x, image: () => x.getImageData(0, 0, size * RATIO, size * RATIO) };
}

export function addIcons(map: GlMap, sun: boolean) {
  const put = (id: string, data: ImageData) => { if (map.hasImage(id)) map.removeImage(id); map.addImage(id, data, { pixelRatio: RATIO }); };
  for (const [k, d] of Object.entries(GLYPH)) {
    const { x, image } = canvas(24);
    x.beginPath(); x.arc(12, 12, 10.5, 0, 7); x.fillStyle = '#fff'; x.fill();
    x.beginPath(); x.arc(12, 12, 9.3, 0, 7); x.fillStyle = sun ? '#000' : POI_COLOR[k]; x.fill();
    x.translate(6.2, 6.2); x.scale(0.485, 0.485);
    x.strokeStyle = '#fff'; x.lineWidth = 2.6; x.lineCap = x.lineJoin = 'round';
    x.stroke(new Path2D(d));
    put(`poi-${k}`, image());
  }
  {
    const { x, image } = canvas(16); // jednosměrka
    x.strokeStyle = sun ? '#000' : '#6d7680'; x.lineWidth = 1.6; x.lineCap = x.lineJoin = 'round';
    x.stroke(new Path2D('M3 8h10M9.5 4.5L13 8l-3.5 3.5'));
    put('oneway', image());
  }
  {
    const { x, image } = canvas(24); // rychlostní limit
    x.beginPath(); x.arc(12, 12, 10, 0, 7); x.fillStyle = '#fff'; x.fill(); x.lineWidth = 2.6; x.strokeStyle = '#c8201c'; x.stroke();
    put('limit', image());
  }
}
