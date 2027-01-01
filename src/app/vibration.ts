import { pattern, type Signal } from '../core/vibration';
import { settings } from './state';

/** Safari na iPhonu webovým aplikacím vibrovat nedovolí; počítač funkci mívá, ale nemá čím. */
export const canVibrate = 'vibrate' in navigator && navigator.maxTouchPoints > 0;
export const play = (p: number[]) => { if (canVibrate) navigator.vibrate(p); };
export const buzz = (p: Signal | number[]) => { if (settings.value.vibrate) play(typeof p === 'string' ? pattern(p) : p); };
