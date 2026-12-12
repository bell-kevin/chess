import { describe, expect, it } from 'vitest';
import { ChessBot } from '../ChessBot';
import { ChessGame, STARTING_FEN } from '../ChessGame';
import { BOOK_LINES, bookMove } from '../openingBook';
import { getSquareName, parseSquareName } from '../utils';
import { Move } from '../types';

const coordinate = (move: Move | null) =>
  move ? `${getSquareName(move.from)}${getSquareName(move.to)}` : 'none';

/** Every move the book knows in the starting position. */
const FIRST_MOVES = new Set(BOOK_LINES.map((line) => line.split(' ')[0]));

describe('opening book', () => {
  it.each(BOOK_LINES)('is legal move by move: %s', (line) => {
    const game = new ChessGame();
    for (const text of line.split(' ')) {
      const played = game.makeMove(parseSquareName(text.slice(0, 2))!, parseSquareName(text.slice(2, 4))!);
      expect(played, `${text} in ${line}`).not.toBeNull();
    }
  });

  it('covers the main first moves for both sides', () => {
    expect([...FIRST_MOVES].sort()).toEqual(['c2c4', 'd2d4', 'e2e4', 'g1f3']);
    const replies = new Set(
      BOOK_LINES.filter((line) => line.startsWith('e2e4 ')).map((line) => line.split(' ')[1]),
    );
    for (const reply of ['e7e5', 'c7c5', 'e7e6', 'c7c6']) expect(replies).toContain(reply);
  });

  it('answers from the book in a book position, with a legal move', () => {
    const game = new ChessGame();
    for (const random of [0, 0.3, 0.6, 0.99]) {
      const move = bookMove(game, () => random);
      expect(FIRST_MOVES).toContain(coordinate(move));
      expect(game.getLegalMoves()).toContain(move);
    }
  });

  it('knows a position however the move counters read', () => {
    // 1.e4 e5 2.Nf3, with different clocks: still the same book position.
    const fen = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 7 30';
    expect(bookMove(new ChessGame(fen), () => 0)).not.toBeNull();
  });

  it('has nothing to say once the game leaves the book', () => {
    const fen = 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1';
    expect(bookMove(new ChessGame(fen))).toBeNull();
  });

  it('is what the bot opens with, and only when it is allowed to be', () => {
    const fromBook = new ChessBot('hard', { random: () => 0 }).findBestMove(new ChessGame());
    expect(FIRST_MOVES).toContain(coordinate(fromBook));

    // Very Easy plays at random, book or no book.
    const random = new ChessBot('very-easy', { random: () => 0.999 }).findBestMove(new ChessGame());
    expect(coordinate(random)).toBe('g1h3');

    const searched = new ChessBot('hard', { useBook: false, random: () => 0 }).findBestMove(
      new ChessGame(STARTING_FEN),
    );
    expect(searched).not.toBeNull();
  });
});
