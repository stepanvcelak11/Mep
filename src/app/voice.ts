import { settings } from './state';

let voice: SpeechSynthesisVoice | null = null;
const pick = () => { voice = speechSynthesis.getVoices().filter((v) => v.lang.startsWith('cs')).sort((a, b) => +b.localService - +a.localService)[0] ?? null; };
if ('speechSynthesis' in window) { pick(); speechSynthesis.addEventListener?.('voiceschanged', pick); }
export const hasCzechVoice = () => !!voice;

export function speak(text: string, urgent = false) {
  if (!settings.value.voice || !('speechSynthesis' in window)) return;
  if (urgent) speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text.replace(/·/g, ',').replace(/→/g, 'směr'));
  u.lang = 'cs-CZ'; if (voice) u.voice = voice;
  speechSynthesis.speak(u);
}
/** iOS dovolí mluvit jen poté, co řeč poprvé spustil dotek uživatele. */
export function unlockVoice() { if ('speechSynthesis' in window) { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); } }

export function sayDistance(m: number): string {
  if (m >= 950) { const k = Math.round(m / 100) / 10; return Number.isInteger(k) ? `${k} ${k === 1 ? 'kilometr' : k < 5 ? 'kilometry' : 'kilometrů'}` : `${String(k).replace('.', ',')} kilometru`; }
  return `${m < 100 ? Math.round(m / 10) * 10 : Math.round(m / 50) * 50} metrů`;
}
