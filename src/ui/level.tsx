import { type Level, LEVEL_NAME } from '../core/effort';

/** Štítek obtížnosti; význam nese text, barva jen pomáhá. */
export const levelText = (l: Level | null) => (l ? <i class={`level l${l}`}>{LEVEL_NAME[l]}</i> : null);
