import { describe, expect, it } from 'vitest';
import { ChessGame, STARTING_FEN } from '../ChessGame';
import { loadSavedGame, replayGame, saveGame, SavedGame, toCoordinate } from '../savedGame';
import { parseSquareName } from '../utils';

/** Enough of the Storage interface for these tests, kept in a plain map. */
const memoryStorage = (initial: Record<string, string> = {}): Storage => {
  const data = new Map(Object.entries(initial));
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => void data.delete(key),
    setItem: (key, value) => void data.set(key, value),
  };
};

const sq = (name: string) => parseSquareName(name)!;

const saved = (overrides: Partial<SavedGame> = {}): SavedGame => ({
  version: 1,
  startFen: STARTING_FEN,
  moves: [],
  playerColor: 'white',
  difficulty: 'hard',
  winMode: false,
  ...overrides,
});

describe('saved games', () => {
  it('writes moves in coordinate form, promotions included', () => {
    expect(toCoordinate({ from: sq('e2'), to: sq('e4') })).toBe('e2e4');
    expect(toCoordinate({ from: sq('b7'), to: sq('b8'), promotion: 'knight' })).toBe('b7b8n');
    expect(toCoordinate({ from: sq('a2'), to: sq('a1'), promotion: 'queen' })).toBe('a2a1q');
  });

  it('resumes a game exactly: position, notation, undo and repetition', () => {
    // Castling, en passant and an under-promotion, then a knight shuffle that
    // the repetition history has to remember.
    const original = new ChessGame('r3k2r/1P6/8/8/5p2/8/4P3/R3K2R w KQkq - 0 1');
    const moves = ['e1g1', 'e8g8', 'e2e4', 'f4e3', 'b7b8n', 'f8f1'];
    for (const move of moves) {
      const promotion = move[4] === 'n' ? 'knight' : undefined;
      expect(original.makeMove(sq(move.slice(0, 2)), sq(move.slice(2, 4)), promotion)).not.toBeNull();
    }

    const storage = memoryStorage();
    saveGame(
      saved({
        startFen: 'r3k2r/1P6/8/8/5p2/8/4P3/R3K2R w KQkq - 0 1',
        moves: original.getMoveHistory().map(toCoordinate),
        playerColor: 'black',
        winMode: true,
      }),
      storage,
    );
    const loaded = loadSavedGame(storage);

    expect(loaded).not.toBeNull();
    expect(loaded!.saved.playerColor).toBe('black');
    expect(loaded!.saved.difficulty).toBe('hard');
    expect(loaded!.saved.winMode).toBe(true);
    expect(loaded!.game.toFEN()).toBe(original.toFEN());
    expect(loaded!.game.getMoveHistory().map((move) => move.san)).toEqual(
      original.getMoveHistory().map((move) => move.san),
    );
    expect(loaded!.game.getRepetitionHistory()).toEqual(original.getRepetitionHistory());
    expect(loaded!.game.undoLastMove()?.san).toBe('Rxf1+');
  });

  it('has nothing to resume when nothing was saved', () => {
    expect(loadSavedGame(memoryStorage())).toBeNull();
    expect(loadSavedGame(null)).toBeNull();
  });

  it('ignores a save it cannot trust rather than resuming the wrong game', () => {
    const load = (value: string) => loadSavedGame(memoryStorage({ 'chess:saved-game': value }));
    expect(load('not json')).toBeNull();
    expect(load(JSON.stringify({ ...saved(), version: 2 }))).toBeNull();
    expect(load(JSON.stringify({ ...saved(), difficulty: 'impossible' }))).toBeNull();
    expect(load(JSON.stringify(saved({ moves: ['e2e5'] })))).toBeNull();
    expect(load(JSON.stringify(saved({ startFen: 'nonsense' })))).toBeNull();
  });

  it('refuses a promotion that does not say what it became', () => {
    const fen = '8/1P5k/8/8/8/8/8/K7 w - - 0 1';
    expect(replayGame(fen, ['b7b8'])).toBeNull();
    expect(replayGame(fen, ['b7b8r'])?.toFEN()).toBe('1R6/7k/8/8/8/8/8/K7 b - - 0 1');
  });

  it('carries on when storage refuses to be used', () => {
    const broken = {
      ...memoryStorage(),
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('full');
      },
    } as Storage;
    expect(() => saveGame(saved(), broken)).not.toThrow();
    expect(loadSavedGame(broken)).toBeNull();
  });
});
