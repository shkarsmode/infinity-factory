import type { Game } from '../game/Game';

/** The running game, set once at startup, for interface actions. */
export const ref = { game: null as unknown as Game };
