import { describe, expect, it } from 'vitest';
import { ChessGame, STARTING_FEN } from '../ChessGame';
import { pgnResult, toPGN } from '../pgn';
import { parseSquareName } from '../utils';

const play = (game: ChessGame, ...moves: string[]) => {
  for (const move of moves) {
    const played = game.makeMove(parseSquareName(move.slice(0, 2))!, parseSquareName(move.slice(2, 4))!);
    expect(played, move).not.toBeNull();
  }
  return game;
};

const DATE = new Date(2026, 11, 11);

describe('PGN export', () => {
  it('writes the seven tags in order and numbers the moves', () => {
    const game = play(new ChessGame(), 'f2f3', 'e7e5', 'g2g4', 'd8h4');
    const pgn = toPGN({
      startFen: STARTING_FEN,
      moves: game.getMoveHistory(),
      result: pgnResult(game.getGameState()),
      white: 'Player',
      black: 'Chess Master (Hard)',
      date: DATE,
      site: 'https://bell-kevin.github.io/chess/',
    });

    expect(pgn).toBe(
      [
        '[Event "Casual game"]',
        '[Site "https://bell-kevin.github.io/chess/"]',
        '[Date "2026.12.11"]',
        '[Round "-"]',
        '[White "Player"]',
        '[Black "Chess Master (Hard)"]',
        '[Result "0-1"]',
        '',
        '1. f3 e5 2. g4 Qh4# 0-1',
        '',
      ].join('\n'),
    );
  });

  it('records a game begun from a position, Black to move', () => {
    const fen = '4k3/8/8/8/8/8/4P3/4K3 b - - 0 12';
    const game = play(new ChessGame(fen), 'e8d7', 'e2e4', 'd7c6');
    const pgn = toPGN({
      startFen: fen,
      moves: game.getMoveHistory(),
      result: '*',
      white: 'A',
      black: 'B',
      date: DATE,
    });

    expect(pgn).toContain('[SetUp "1"]\n[FEN "4k3/8/8/8/8/8/4P3/4K3 b - - 0 12"]');
    expect(pgn).toContain('12... Kd7 13. e4 Kc6 *');
  });

  it('gives each kind of ending its result', () => {
    expect(pgnResult({ gameOver: false, winner: null })).toBe('*');
    expect(pgnResult({ gameOver: true, winner: 'white' })).toBe('1-0');
    expect(pgnResult({ gameOver: true, winner: 'black' })).toBe('0-1');
    expect(pgnResult({ gameOver: true, winner: null })).toBe('1/2-1/2');
  });

  it('keeps every line of move text within 80 characters', () => {
    // The Breyer Ruy Lopez: long enough to need a second line.
    const game = play(
      new ChessGame(),
      'e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5', 'a7a6', 'b5a4', 'g8f6', 'e1g1', 'f8e7',
      'f1e1', 'b7b5', 'a4b3', 'd7d6', 'c2c3', 'e8g8', 'h2h3', 'c6b8', 'd2d4', 'b8d7',
    );
    const pgn = toPGN({
      startFen: STARTING_FEN,
      moves: game.getMoveHistory(),
      result: '*',
      white: 'A',
      black: 'B',
      date: DATE,
    });
    const moveText = pgn.split('\n\n')[1].trim().split('\n');
    expect(moveText.length).toBeGreaterThan(1);
    for (const line of moveText) expect(line.length).toBeLessThanOrEqual(80);
  });

  it('escapes quotes in tag values', () => {
    const pgn = toPGN({ startFen: STARTING_FEN, moves: [], result: '*', white: 'The "Bot"', black: 'B' });
    expect(pgn).toContain('[White "The \\"Bot\\""]');
  });
});
