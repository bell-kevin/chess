import { describe, expect, it } from 'vitest';
import { ChessGame, STARTING_FEN } from '../ChessGame';
import { pgnResult, toPGN } from '../pgn';
import { loadSavedGame, replayGame } from '../savedGame';
import { turnRows } from '../turns';
import { parseSquareName } from '../utils';

const play = (game: ChessGame, ...moves: string[]) => {
  for (const move of moves) {
    const played = game.makeMove(
      parseSquareName(move.slice(0, 2))!,
      parseSquareName(move.slice(2, 4))!,
    );
    expect(played, move).not.toBeNull();
  }
  return game;
};

const doubleMove = (fen = STARTING_FEN) => new ChessGame(fen, { movesPerTurn: 2 });

const hashIsConsistent = (game: ChessGame) => {
  const { lo, hi } = game.computeHashFromScratch();
  return lo === game.getHashLo() && hi === game.getHashHi();
};

describe('multi-move games', () => {
  it('plays ordinary chess when left at one move per turn', () => {
    const game = play(new ChessGame(), 'e2e4');
    expect(game.getCurrentPlayer()).toBe('black');
    expect(game.getGameState().movesPerTurn).toBe(1);
  });

  it('gives White a single first move, then each side two in a row', () => {
    const game = doubleMove();
    expect(game.getGameState()).toMatchObject({ movesThisTurn: 1, movesLeftInTurn: 1 });

    play(game, 'e2e4');
    expect(game.getCurrentPlayer()).toBe('black');
    expect(game.getGameState()).toMatchObject({ movesThisTurn: 2, movesLeftInTurn: 2 });

    play(game, 'e7e5');
    expect(game.getCurrentPlayer()).toBe('black');
    expect(game.getGameState().movesLeftInTurn).toBe(1);

    play(game, 'g8f6');
    expect(game.getCurrentPlayer()).toBe('white');
    play(game, 'g1f3', 'b1c3');
    expect(game.getCurrentPlayer()).toBe('black');
    expect(hashIsConsistent(game)).toBe(true);
  });

  it('allows three moves a turn', () => {
    const game = new ChessGame(STARTING_FEN, { movesPerTurn: 3 });
    play(game, 'e2e4', 'e7e5', 'g8f6', 'b8c6');
    expect(game.getCurrentPlayer()).toBe('white');
    play(game, 'g1f3', 'b1c3', 'f1c4');
    expect(game.getCurrentPlayer()).toBe('black');
  });

  it('counts a full move once both sides have had a turn', () => {
    const game = play(doubleMove(), 'e2e4', 'e7e5', 'g8f6');
    expect(game.getGameState().fullmoveNumber).toBe(2);
    play(game, 'g1f3', 'b1c3', 'b8c6');
    // Black is halfway through its turn, so the round is not over yet.
    expect(game.getGameState().fullmoveNumber).toBe(2);
    play(game, 'd7d6');
    expect(game.getGameState().fullmoveNumber).toBe(3);
  });

  it('ends the turn at once on a check', () => {
    // After 1. d4 e6, Black's ...Bb4+ is check with the first move of the turn.
    const game = play(doubleMove(), 'd2d4', 'e7e6', 'f8b4');
    expect(game.getGameState().isCheck).toBe(true);
    expect(game.getCurrentPlayer()).toBe('white');
    // White must get out of check first, then has a second move.
    play(game, 'c2c3');
    expect(game.getCurrentPlayer()).toBe('white');
    expect(game.getGameState().movesLeftInTurn).toBe(1);
  });

  it('ends the turn on a check given with the first move of it', () => {
    const game = play(doubleMove(), 'e2e4', 'd7d6', 'e7e6');
    play(game, 'f1b5');
    expect(game.getCurrentPlayer()).toBe('black');
    expect(game.getMoveHistory().slice(-1)[0]?.san).toBe('Bb5+');
  });

  it('only lets a double step be taken en passant when it ended the turn', () => {
    const game = play(doubleMove(), 'e2e4', 'd7d5', 'd5d4');
    // White's c4 is the first of two moves, so the chance is gone after Nf3.
    play(game, 'c2c4', 'g1f3');
    expect(game.getLegalMoves().some((move) => move.enPassant)).toBe(false);

    const later = play(doubleMove(), 'e2e4', 'd7d5', 'd5d4');
    play(later, 'g1f3', 'c2c4');
    expect(later.getLegalMoves().some((move) => move.enPassant)).toBe(true);
    expect(hashIsConsistent(later)).toBe(true);
  });

  it('never lets a side take its own pawn en passant mid-turn', () => {
    const game = play(doubleMove(), 'e2e4', 'a7a6', 'b7b5');
    play(game, 'd2d4');
    expect(game.getCurrentPlayer()).toBe('white');
    expect(game.getLegalMoves().some((move) => move.enPassant)).toBe(false);
  });

  it('passes the turn early when the side has no second move', () => {
    // White's king on h1 is boxed in by the rook and knight, so after a4-a5
    // White has nothing left to play, and the turn goes to Black.
    const game = doubleMove('4k1r1/8/p7/8/P7/5n2/8/7K b - - 0 5');
    play(game, 'e8d8');
    play(game, 'a4a5');
    expect(game.getCurrentPlayer()).toBe('black');
    expect(game.getGameState().gameOver).toBe(false);
    expect(hashIsConsistent(game)).toBe(true);
  });

  it('finds checkmate the usual way', () => {
    // Fool's mate needs only Black's single replies here: ...e5 and ...Qh4#.
    const game = play(doubleMove(), 'f2f3', 'e7e5', 'a7a6', 'g2g4', 'h2h3', 'd8h4');
    expect(game.getGameState()).toMatchObject({ isCheckmate: true, winner: 'black' });
    expect(game.getMoveHistory().slice(-1)[0]?.san).toBe('Qh4#');
  });

  it('takes a move back one at a time, turn counters and all', () => {
    const game = play(doubleMove(), 'e2e4', 'e7e5', 'g8f6');
    const fenAfterFirst = play(doubleMove(), 'e2e4', 'e7e5').toFEN();
    game.undoLastMove();
    expect(game.getCurrentPlayer()).toBe('black');
    expect(game.getGameState().movesLeftInTurn).toBe(1);
    expect(game.toFEN()).toBe(fenAfterFirst);
    game.undoLastMove();
    expect(game.getGameState().movesLeftInTurn).toBe(2);
    game.undoLastMove();
    expect(game.toFEN()).toBe(STARTING_FEN);
    expect(game.getGameState()).toMatchObject({ movesThisTurn: 1, movesLeftInTurn: 1 });
  });

  it('keeps the setting through a reset unless told otherwise', () => {
    const game = play(doubleMove(), 'e2e4');
    game.reset();
    expect(game.getMovesPerTurn()).toBe(2);
    game.reset(STARTING_FEN, 1);
    expect(game.getMovesPerTurn()).toBe(1);
    game.reset(STARTING_FEN, 9);
    expect(game.getMovesPerTurn()).toBe(3);
  });

  it('is replayed from a save with its moves per turn', () => {
    const moves = ['e2e4', 'e7e5', 'g8f6', 'g1f3', 'b1c3'];
    const game = replayGame(STARTING_FEN, moves, 2);
    expect(game?.getCurrentPlayer()).toBe('black');
    // The same moves are not a legal ordinary game.
    expect(replayGame(STARTING_FEN, moves)).toBeNull();
  });

  it('refuses a save with an impossible number of moves per turn', () => {
    const storage = new Map<string, string>();
    const fake = {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => void storage.set(key, value),
    } as unknown as Storage;
    const save = (movesPerTurn: number) =>
      fake.setItem(
        'chess:saved-game',
        JSON.stringify({
          version: 1,
          startFen: STARTING_FEN,
          moves: ['e2e4', 'e7e5', 'g8f6'],
          playerColor: 'white',
          difficulty: 'medium',
          winMode: false,
          movesPerTurn,
        }),
      );
    save(2);
    expect(loadSavedGame(fake)?.saved.movesPerTurn).toBe(2);
    save(7);
    expect(loadSavedGame(fake)).toBeNull();
  });

  it('lists a turn of several moves together', () => {
    const game = play(doubleMove(), 'e2e4', 'e7e5', 'g8f6', 'g1f3');
    const rows = turnRows(game.getMoveHistory());
    expect(rows.map((row) => [row.white?.moves.length, row.black?.moves.length])).toEqual([
      [1, 2],
      [1, undefined],
    ]);
  });

  it('writes a multi-move game as PGN with each turn together', () => {
    const game = play(doubleMove(), 'e2e4', 'e7e5', 'g8f6', 'g1f3', 'b1c3');
    const pgn = toPGN({
      startFen: STARTING_FEN,
      moves: game.getMoveHistory(),
      result: pgnResult(game.getGameState()),
      white: 'Player',
      black: 'Bot',
      date: new Date(2026, 11, 15),
      movesPerTurn: 2,
    });
    expect(pgn).toContain('[Variant "Multi-move (2 moves per turn)"]');
    expect(pgn).toContain('1. e4 e5 Nf6 2. Nf3 Nc3 *');
  });
});
