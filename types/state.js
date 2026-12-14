// Typen des Spielstands als JSDoc, nur für die Typprüfung (npm run typecheck).
// Wird nie geladen oder ausgeliefert. Verwendung in einer Datei mit // @ts-check:
//   /** @param {import('../types/state.js').GameState} state */
// Weitere Felder sind erlaubt (Record<string, any>), damit ältere Spielstände
// und seltene Zusatzfelder ohne Typfehler durchgehen.

/** Spieler-Kennung, z. B. 'player_1'. @typedef {string} PlayerId */

/**
 * @typedef {{
 *   id: string,
 *   owner: PlayerId,
 *   type: string,
 *   q: number,
 *   r: number,
 *   hp: number,
 *   mp?: number,
 *   hasMoved?: boolean,
 *   acted?: boolean,
 *   vet?: boolean,
 *   kills?: number,
 *   carry?: string | null,
 *   cargo?: { type: string } | null
 * } & Record<string, any>} Unit
 */

/**
 * @typedef {{
 *   q: number,
 *   r: number,
 *   owner: PlayerId | null,
 *   pop: number,
 *   trained?: boolean,
 *   trainedShip?: boolean,
 *   isCapital?: boolean,
 *   rewards?: Record<string, string>,
 *   pending?: number[]
 * } & Record<string, any>} City
 */

/**
 * @typedef {{
 *   mapSize: string,
 *   mapType: string,
 *   mapW: number,
 *   mapH: number,
 *   terrain: string[],
 *   players: PlayerId[],
 *   tribes: Record<PlayerId, string>,
 *   turn: PlayerId,
 *   round: number,
 *   winner: PlayerId | null,
 *   units: Unit[],
 *   cities: City[],
 *   stars: Record<PlayerId, number>,
 *   techs: Record<PlayerId, string[]>,
 *   explored: Record<PlayerId, string[]>,
 *   resources: Record<string, string>,
 *   improvements: Record<string, string>,
 *   bridges: Record<string, number>,
 *   roads?: Record<string, boolean>,
 *   ruins: Record<string, boolean>,
 *   ai: PlayerId[],
 *   aiLevel: string,
 *   persona?: Record<PlayerId, string>,
 *   peace: Record<string, any>,
 *   history: any[],
 *   rngSeed: number,
 *   admin?: boolean,
 *   online?: boolean,
 *   rev?: number
 * } & Record<string, any>} GameState
 */

export {};
