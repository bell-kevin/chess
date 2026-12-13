import { describe, expect, it } from 'vitest';
import { ChessGame, STARTING_FEN } from '../ChessGame';

/**
 * The search leans on a few shortcuts the rules engine provides: an
 * incrementally updated position hash, a captures-only move generator and an
 * early-exit "is there any legal move" test. Each one is checked here against
 * the slow, obviously correct way of getting the same answer, at every node of
 * a small tree walk from positions chosen for castling, en passant, promotions
 * and pins.
 */
const POSITIONS = [
  STARTING_FEN,
  // Kiwipete: castling both ways, pins, en passant chances.
  'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1',
  // En passant pins along the rank.
  '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1',
  // Promotions, including capture-promotions, for both sides.
  'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1',
  // Castling rights that a rook capture has to revoke.
  'rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8',
];

/** Calls `visit` on every position reachable within `depth` plies. */
const walk = (game: ChessGame, depth: number, visit: (game: ChessGame) => void) => {
  visit(game);
  if (depth === 0) return;
  for (const move of game.getLegalMoves(game.getCurrentPlayer())) {
    game.applyMove(move);
    walk(game, depth - 1, visit);
    game.revertMove();
  }
};

const describeMove = (move: { from: { row: number; col: number }; to: { row: number; col: number }; promotion?: string }) =>
  `${move.from.row}${move.from.col}${move.to.row}${move.to.col}${move.promotion ?? ''}`;

describe('incremental hash', () => {
  it.each(POSITIONS)('matches a from-scratch hash at every node from %s', (fen) => {
    const game = new ChessGame(fen, { trackRepetition: false });
    let checked = 0;
    walk(game, 3, (node) => {
      const fresh = node.computeHashFromScratch();
      expect(node.getHashLo()).toBe(fresh.lo);
      expect(node.getHashHi()).toBe(fresh.hi);
      checked += 1;
    });
    expect(checked).toBeGreaterThan(100);
  });

  it('keeps its two halves unrelated', () => {
    // The keys used to come from xorshift32 in lo/hi pairs, which made every
    // hi a fixed linear function of its lo: one xorshift step. XOR-ing keys
    // keeps that relation, so whole hashes had it too, and the 64-bit
    // fingerprint carried only 32 bits. No position should show it now.
    const step = (x: number) => {
      x ^= x << 13;
      x ^= x >>> 17;
      x ^= x << 5;
      return x | 0;
    };
    let related = 0;
    let checked = 0;
    walk(new ChessGame(POSITIONS[1], { trackRepetition: false }), 2, (node) => {
      if (step(node.getHashLo()) === node.getHashHi()) related += 1;
      checked += 1;
    });
    expect(checked).toBeGreaterThan(100);
    expect(related).toBe(0);
  });

  it('is restored exactly when a move is taken back', () => {
    const game = new ChessGame(POSITIONS[1], { trackRepetition: false });
    const lo = game.getHashLo();
    const hi = game.getHashHi();
    game.perft(3);
    expect(game.getHashLo()).toBe(lo);
    expect(game.getHashHi()).toBe(hi);
  });

  it('tells apart positions that differ only in the side to move', () => {
    const white = new ChessGame('4k3/8/8/8/8/8/8/4K3 w - - 0 1');
    const black = new ChessGame('4k3/8/8/8/8/8/8/4K3 b - - 0 1');
    expect(white.getHashLo() === black.getHashLo() && white.getHashHi() === black.getHashHi()).toBe(
      false,
    );
  });

  it('gives a transposed position the same hash', () => {
    // 1.Nf3 Nf6 2.Nc3 and 1.Nc3 Nf6 2.Nf3 reach the same position.
    const a = new ChessGame();
    a.makeMove({ row: 7, col: 6 }, { row: 5, col: 5 });
    a.makeMove({ row: 0, col: 6 }, { row: 2, col: 5 });
    a.makeMove({ row: 7, col: 1 }, { row: 5, col: 2 });
    const b = new ChessGame();
    b.makeMove({ row: 7, col: 1 }, { row: 5, col: 2 });
    b.makeMove({ row: 0, col: 6 }, { row: 2, col: 5 });
    b.makeMove({ row: 7, col: 6 }, { row: 5, col: 5 });
    expect(a.getHashLo()).toBe(b.getHashLo());
    expect(a.getHashHi()).toBe(b.getHashHi());
  });
});

describe('captures-only generation', () => {
  it.each(POSITIONS)('returns exactly the captures and promotions from %s', (fen) => {
    const game = new ChessGame(fen, { trackRepetition: false });
    walk(game, 2, (node) => {
      for (const color of ['white', 'black'] as const) {
        const expected = node
          .generatePseudoLegalMoves(color)
          .filter((move) => move.capturedPiece || move.promotion)
          .map(describeMove);
        const actual = node.generatePseudoLegalCaptures(color).map(describeMove);
        expect(actual).toEqual(expected);
      }
    });
  });
});

describe('legality shortcuts', () => {
  it.each(POSITIONS)('agree with the full legal move list from %s', (fen) => {
    const game = new ChessGame(fen, { trackRepetition: false });
    walk(game, 2, (node) => {
      const color = node.getCurrentPlayer();
      const inCheck = node.isKingInCheck(color);
      for (const move of node.generatePseudoLegalMoves(color)) {
        // The fast path must never disagree with the full test.
        expect(node.leavesOwnKingInCheck(move, inCheck)).toBe(node.leavesOwnKingInCheck(move));
      }
      const fresh = new ChessGame(node.toFEN(), { trackRepetition: false });
      expect(fresh.hasLegalMove()).toBe(fresh.getLegalMoves().length > 0);
    });
  });

  it('finds no legal move in checkmate or stalemate', () => {
    expect(new ChessGame('R5k1/5ppp/8/8/8/8/8/6K1 b - - 0 1').hasLegalMove()).toBe(false);
    expect(new ChessGame('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1').hasLegalMove()).toBe(false);
  });

  it('lets a pinned piece move only along the pin', () => {
    // The queen on g2 pins the bishop on b7 to the king on a8: the bishop may
    // slide along the g2-a8 diagonal, capture included, and nowhere else.
    const game = new ChessGame('k7/1b6/8/8/8/8/6Q1/K7 b - - 0 1');
    const destinations = game
      .getLegalMovesFrom({ row: 1, col: 1 })
      .map((move) => `${move.to.row}${move.to.col}`)
      .sort();
    expect(destinations).toEqual(['22', '33', '44', '55', '66']);
  });
});

describe('null move', () => {
  // The starting position after 1.e4, where an en passant square is set.
  const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1';

  it.each([...POSITIONS, AFTER_E4])('passes the turn and puts it back exactly: %s', (fen) => {
    const game = new ChessGame(fen, { trackRepetition: false });
    const before = { fen: game.toFEN(), lo: game.getHashLo(), hi: game.getHashHi() };

    game.applyNullMove();
    expect(game.getCurrentPlayer()).not.toBe(fen.split(' ')[1] === 'w' ? 'white' : 'black');
    // The incremental hash must match one computed from scratch, or the
    // transposition table would confuse the position with another.
    expect(game.computeHashFromScratch()).toEqual({ lo: game.getHashLo(), hi: game.getHashHi() });
    // An en passant chance lapses with the turn.
    expect(game.toFEN().split(' ')[3]).toBe('-');

    game.revertNullMove();
    expect({ fen: game.toFEN(), lo: game.getHashLo(), hi: game.getHashHi() }).toEqual(before);
  });
});

