import { ChessGame } from './ChessGame';
import { Move } from './types';
import { getSquareName } from './utils';

/**
 * Mainstream opening lines, one per string, as moves in coordinate form.
 * Between them they cover the common first moves for both sides, so the bot
 * opens like a chess player whichever colour it has, rather than searching its
 * way to the first move that scores well at a shallow depth: on the easier
 * levels that meant openings like 1...g5 or 1...a6.
 *
 * Every line is replayed by the tests, so a typo cannot reach the bot.
 */
export const BOOK_LINES: string[] = [
  // Ruy Lopez, closed
  'e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1 f8e7 f1e1 b7b5 a4b3 d7d6 c2c3 e8g8',
  // Ruy Lopez, Berlin-style with Nc3
  'e2e4 e7e5 g1f3 b8c6 b1c3 g8f6 f1b5 f8b4 e1g1 e8g8 d2d3 d7d6',
  // Italian, Giuoco Pianissimo
  'e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 c2c3 g8f6 d2d3 d7d6 e1g1 e8g8',
  // Scotch
  'e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f3d4 g8f6 d4c6 b7c6 e4e5 d8e7',
  // Petroff
  'e2e4 e7e5 g1f3 g8f6 f3e5 d7d6 e5f3 f6e4 d2d4 d6d5 f1d3',
  // Vienna
  'e2e4 e7e5 b1c3 g8f6 f1c4 b8c6 d2d3 f8b4 g1f3 d7d5',
  // Sicilian Najdorf, English Attack setup
  'e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 a7a6 c1e3 e7e5 d4b3 c8e6',
  // Sicilian Sveshnikov
  'e2e4 c7c5 g1f3 b8c6 d2d4 c5d4 f3d4 g8f6 b1c3 e7e5 d4b5 d7d6 c1g5 a7a6 b5a3 b7b5',
  // Sicilian Taimanov
  'e2e4 c7c5 g1f3 e7e6 d2d4 c5d4 f3d4 b8c6 b1c3 d8c7 c1e3 a7a6',
  // Sicilian Alapin
  'e2e4 c7c5 c2c3 g8f6 e4e5 f6d5 d2d4 c5d4 g1f3 b8c6 c3d4 d7d6',
  // French Classical, Steinitz
  'e2e4 e7e6 d2d4 d7d5 b1c3 g8f6 e4e5 f6d7 f2f4 c7c5 g1f3 b8c6 c1e3',
  // French Tarrasch
  'e2e4 e7e6 d2d4 d7d5 b1d2 c7c5 e4d5 e6d5 g1f3 b8c6 f1b5 f8d6',
  // Caro-Kann Classical
  'e2e4 c7c6 d2d4 d7d5 b1c3 d5e4 c3e4 c8f5 e4g3 f5g6 h2h4 h7h6 g1f3 b8d7',
  // Caro-Kann Advance
  'e2e4 c7c6 d2d4 d7d5 e4e5 c8f5 g1f3 e7e6 f1e2 c6c5 c1e3',
  // Scandinavian
  'e2e4 d7d5 e4d5 d8d5 b1c3 d5a5 d2d4 g8f6 g1f3 c7c6 f1c4 c8f5',
  // Pirc
  'e2e4 d7d6 d2d4 g8f6 b1c3 g7g6 g1f3 f8g7 f1e2 e8g8 e1g1',
  // Modern
  'e2e4 g7g6 d2d4 f8g7 b1c3 d7d6 c1e3 a7a6 d1d2 b8d7',
  // Alekhine
  'e2e4 g8f6 e4e5 f6d5 d2d4 d7d6 g1f3 c8g4 f1e2 e7e6 e1g1 f8e7',
  // Queen's Gambit Declined, Tartakower
  'd2d4 d7d5 c2c4 e7e6 b1c3 g8f6 c1g5 f8e7 e2e3 e8g8 g1f3 h7h6 g5h4 b7b6',
  // Slav
  'd2d4 d7d5 c2c4 c7c6 g1f3 g8f6 b1c3 d5c4 a2a4 c8f5 e2e3 e7e6 f1c4 f8b4',
  // Queen's Gambit Accepted
  'd2d4 d7d5 c2c4 d5c4 g1f3 g8f6 e2e3 e7e6 f1c4 c7c5 e1g1 a7a6',
  // Colle-Zukertort
  'd2d4 d7d5 g1f3 g8f6 e2e3 e7e6 f1d3 c7c5 b2b3 b8c6 e1g1 f8d6 c1b2 e8g8',
  // London
  'd2d4 g8f6 c1f4 d7d5 e2e3 c7c5 c2c3 b8c6 b1d2 e7e6 g1f3 f8d6 f4g3 e8g8',
  // King's Indian, Classical
  'd2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4 d7d6 g1f3 e8g8 f1e2 e7e5 e1g1 b8c6',
  // Grünfeld, Exchange
  'd2d4 g8f6 c2c4 g7g6 b1c3 d7d5 c4d5 f6d5 e2e4 d5c3 b2c3 f8g7 g1f3 c7c5',
  // Nimzo-Indian, Rubinstein
  'd2d4 g8f6 c2c4 e7e6 b1c3 f8b4 e2e3 e8g8 f1d3 d7d5 g1f3 c7c5 e1g1',
  // Queen's Indian
  'd2d4 g8f6 c2c4 e7e6 g1f3 b7b6 g2g3 c8a6 b2b3 f8b4 c1d2 b4e7 f1g2 c7c6',
  // Modern Benoni
  'd2d4 g8f6 c2c4 c7c5 d4d5 e7e6 b1c3 e6d5 c4d5 d7d6 e2e4 g7g6 g1f3 f8g7',
  // Dutch, Leningrad
  'd2d4 f7f5 g2g3 g8f6 f1g2 g7g6 g1f3 f8g7 e1g1 e8g8 c2c4 d7d6',
  // English, Four Knights
  'c2c4 e7e5 b1c3 g8f6 g1f3 b8c6 g2g3 d7d5 c4d5 f6d5 f1g2 d5b6 e1g1 f8e7',
  // English into a Queen's Gambit
  'c2c4 g8f6 b1c3 e7e6 g1f3 d7d5 d2d4 f8e7 c1f4 e8g8 e2e3 c7c5',
  // Symmetrical English
  'c2c4 c7c5 b1c3 b8c6 g2g3 g7g6 f1g2 f8g7 g1f3 e7e6 e1g1 g8e7',
  // Réti / King's Indian Attack
  'g1f3 d7d5 g2g3 g8f6 f1g2 e7e6 e1g1 f8e7 d2d3 e8g8 b1d2 c7c5 e2e4 b8c6',
  // Réti into the King's Indian
  'g1f3 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4 d7d6 d2d4 e8g8 f1e2 e7e5',
];

/**
 * A position as the book knows it: the board, the side to move, castling
 * rights and en passant, without the move counters, which differ between
 * otherwise identical positions reached by different move orders.
 */
const bookKey = (game: ChessGame): string => game.toFEN().split(' ').slice(0, 4).join(' ');

const toCoordinate = (move: Move): string =>
  `${getSquareName(move.from)}${getSquareName(move.to)}`;

/** For each book position, the moves played from it and how many lines play each. */
let book: Map<string, Map<string, number>> | null = null;

/** Builds the book the first time it is needed, by replaying every line. */
const getBook = (): Map<string, Map<string, number>> => {
  if (book) return book;
  book = new Map();
  for (const line of BOOK_LINES) {
    const game = new ChessGame(undefined, { trackRepetition: false });
    for (const text of line.split(' ')) {
      const move = game.getLegalMoves().find((candidate) => toCoordinate(candidate) === text);
      // A line the rules reject stops there; the tests make sure none does.
      if (!move) break;
      const key = bookKey(game);
      const replies = book.get(key) ?? new Map<string, number>();
      replies.set(text, (replies.get(text) ?? 0) + 1);
      book.set(key, replies);
      game.applyMove(move);
    }
  }
  return book;
};

/**
 * A book move for the position, or `null` once the game has left the book.
 * Where the lines branch, a move is picked in proportion to how many lines
 * play it, so the bot varies its openings the way people do, and favours the
 * main lines.
 */
export const bookMove = (game: ChessGame, random: () => number = Math.random): Move | null => {
  const replies = getBook().get(bookKey(game));
  if (!replies) return null;

  const total = [...replies.values()].reduce((sum, count) => sum + count, 0);
  let pick = random() * total;
  for (const [text, count] of replies) {
    pick -= count;
    if (pick < 0) {
      return game.getLegalMoves().find((candidate) => toCoordinate(candidate) === text) ?? null;
    }
  }
  return null;
};
