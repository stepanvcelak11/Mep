import type { Puck } from '../app/state';

/** Ukazatel polohy jako SVG v poli 64×64 se středem na uživateli; nahoře je směr. */
export const PUCKS: [Puck['shape'], string][] = [['dot', 'Tečka'], ['arrow', 'Šipka'], ['drop', 'Kapka'], ['ring', 'Terč'], ['car', 'Autíčko'], ['diamond', 'Kosočtverec'], ['star', 'Hvězda'], ['heart', 'Srdce'], ['emoji', 'Emoji'], ['photo', 'Fotka']];
/** Tvary, které samy ukazují směr, a proto se otáčejí. */
export const turns = (s: Puck['shape']) => s === 'arrow' || s === 'drop' || s === 'car';
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function puckSvg(p: Puck, color: string, dir: boolean): string {
  const st = `fill="${color}" stroke="${p.edge}" stroke-width="4" stroke-linejoin="round"`, dot = `<circle cx="32" cy="32" r="11" ${st}/>`;
  const beam = dir && !turns(p.shape) ? `<path class="beam" d="M32 32L17 5a31 31 0 0 1 30 0z" fill="${color}" opacity=".38"/>` : '';
  const body = {
    dot, ring: `<circle cx="32" cy="32" r="14" fill="none" stroke="${p.edge}" stroke-width="9"/><circle cx="32" cy="32" r="14" fill="none" stroke="${color}" stroke-width="5"/><circle cx="32" cy="32" r="4.5" fill="${color}" stroke="${p.edge}" stroke-width="2"/>`,
    arrow: dir ? `<path d="M32 11l15 37-15-8-15 8z" ${st}/>` : dot, drop: dir ? `<path d="M32 8c4 9 14 15 14 26a14 14 0 0 1-28 0c0-11 10-17 14-26z" ${st}/><circle cx="32" cy="34" r="5" fill="${p.edge}"/>` : dot,
    car: `<path d="M24 12h16q5 0 5 7v26q0 7-5 7H24q-5 0-5-7V19q0-7 5-7z" ${st}/><path d="M23 25q9-5 18 0l-2 6H25zM25 42h14l2 4H23z" fill="${p.edge}"/>`,
    diamond: `<path d="M32 16l15 16-15 16-15-16z" ${st}/>`, star: `<path d="M32 14l5.3 11.6 12.7 1.5-9.4 8.6 2.5 12.5L32 42l-11.1 6.2 2.5-12.5-9.4-8.6 12.7-1.5z" ${st}/>`,
    heart: `<path d="M32 48C18 38 15 32 15 26c0-9 12-12 17-4 5-8 17-5 17 4 0 6-3 12-17 22z" ${st}/>`,
    emoji: `<text x="32" y="33" font-size="32" text-anchor="middle" dominant-baseline="central">${esc(p.emoji || '🙂')}</text>`,
    photo: p.photo ? `<clipPath id="pk"><circle cx="32" cy="32" r="16"/></clipPath><circle cx="32" cy="32" r="18" fill="${color}" stroke="${p.edge}" stroke-width="3"/><image href="${esc(p.photo)}" x="16" y="16" width="32" height="32" preserveAspectRatio="xMidYMid slice" clip-path="url(#pk)"/>` : dot,
  }[p.shape];
  // Kužel se točí s telefonem, obrázek zůstává vzhůru.
  return `<svg viewBox="0 0 64 64" width="64" height="64" aria-hidden="true">${beam}</svg><svg class="${turns(p.shape) ? '' : 'up'}" viewBox="0 0 64 64" width="64" height="64" aria-hidden="true">${body}</svg>`;
}
