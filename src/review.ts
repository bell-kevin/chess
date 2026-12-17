import { replayGame, toCoordinate } from './savedGame';
import { GameState, Move } from './types';

/**
 * A move in the list being looked at: the board as it stood after the first
 * `ply` moves of the game. Ply 0 is the position the game began in.
 */
export interface Review {
  ply: number;
  /**
   * The moves up to that point, in coordinate form. The review lasts only while
   * the game still begins with these moves, so an undo past the move being
   * looked at ends it, but the bot's next reply does not.
   */
  line: string;
}

/** The first `ply` moves in coordinate form, joined into one string to compare. */
export const lineOf = (moveHistory: Move[], ply: number): string =>
  moveHistory.slice(0, ply).map(toCoordinate).join(' ');

/** Starts looking at the position after `ply` moves, or stops at the live one. */
export const reviewAt = (moveHistory: Move[], ply: number): Review | null =>
  ply >= 0 && ply < moveHistory.length ? { ply, line: lineOf(moveHistory, ply) } : null;

/** Whether a review still points into this game, or the game has moved on from it. */
export const isReviewing = (review: Review | null, moveHistory: Move[]): review is Review =>
  review !== null &&
  review.ply < moveHistory.length &&
  lineOf(moveHistory, review.ply) === review.line;

/**
 * The board after the first `ply` moves, rebuilt by replaying them from where
 * the game began. `null` only if the moves no longer replay, which a game that
 * reached this position by legal moves never does.
 */
export const positionAfter = (
  startFen: string,
  moveHistory: Move[],
  ply: number,
): GameState | null =>
  replayGame(startFen, moveHistory.slice(0, ply).map(toCoordinate))?.getGameState() ?? null;
