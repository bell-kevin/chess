import { ChessGame } from '../ChessGame';
import { Move } from '../types';

/**
 * Plays `move`, then any reply that lets both moves be walked straight back,
 * then the two reversals, so the game returns to where it started with the
 * position after `move` already in its history. Playing `move` again would
 * repeat that position. Throws if no such reply exists.
 */
export const shuffleBack = (game: ChessGame, move: Move): void => {
  if (!game.makeMove(move.from, move.to, move.promotion)) {
    throw new Error('the move to shuffle is not legal');
  }
  for (const reply of [...game.getLegalMoves()]) {
    game.makeMove(reply.from, reply.to, reply.promotion);
    if (game.makeMove(move.to, move.from)) {
      if (game.makeMove(reply.to, reply.from)) return;
      game.undoLastMove();
    }
    game.undoLastMove();
  }
  throw new Error('no reply could be walked back');
};

/** Whether the position on the board already occurred since the last capture or pawn move. */
export const repeatsEarlierPosition = (game: ChessGame): boolean => {
  const { lo, hi } = game.getRepetitionHistory();
  return lo.some((value, i) => value === game.getHashLo() && hi[i] === game.getHashHi());
};
