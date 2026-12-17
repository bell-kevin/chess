import { Move } from './types';

/** One numbered row of the move list: White's move and Black's reply. */
export interface MovePair {
  number: number;
  white?: Move;
  black?: Move;
}

/**
 * Pairs the moves into numbered rows, counting from the position the game
 * began in. A game loaded from FEN can start on Black's turn and at any move
 * number, so its first row may hold Black's move alone.
 */
export const pairMoves = (moveHistory: Move[], startFen: string): MovePair[] => {
  const fields = startFen.trim().split(/\s+/);
  let moveNumber = Number(fields[5] ?? 1) || 1;
  let whiteToMove = fields[1] !== 'b';

  const pairs: MovePair[] = [];
  for (const move of moveHistory) {
    if (whiteToMove) {
      pairs.push({ number: moveNumber, white: move });
    } else {
      if (pairs.length === 0) pairs.push({ number: moveNumber });
      pairs[pairs.length - 1].black = move;
      moveNumber += 1;
    }
    whiteToMove = !whiteToMove;
  }
  return pairs;
};
