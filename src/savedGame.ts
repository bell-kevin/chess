import { ChessGame, MAX_MOVES_PER_TURN } from './ChessGame';
import { Difficulty, Move, PieceColor, PromotionPiece } from './types';
import { getSquareName, parseSquareName } from './utils';

/**
 * What is kept between visits, so a refresh or a closed tab does not lose the
 * game. The moves are stored rather than the position so that replaying them
 * rebuilds everything a position alone cannot carry: the move list, undo, and
 * the history threefold repetition is judged on.
 */
export interface SavedGame {
  version: 1;
  /** Where the game began: the standard position, or a FEN the player loaded. */
  startFen: string;
  /** The moves played since, in coordinate form: `e2e4`, `e7e8q`. */
  moves: string[];
  playerColor: PieceColor;
  difficulty: Difficulty;
  winMode: boolean;
  /** Moves per turn in a multi-move game. Missing in saves from before it existed. */
  movesPerTurn?: number;
}

const STORAGE_KEY = 'chess:saved-game';

const DIFFICULTIES: Difficulty[] = ['very-easy', 'easy', 'casual', 'medium', 'hard', 'very-hard'];

const PROMOTION_LETTERS: Record<string, PromotionPiece> = {
  q: 'queen',
  r: 'rook',
  b: 'bishop',
  n: 'knight',
};

const PROMOTION_LETTER: Record<PromotionPiece, string> = {
  queen: 'q',
  rook: 'r',
  bishop: 'b',
  knight: 'n',
};

/** A move in coordinate form, the way it is stored: `e2e4`, or `e7e8q`. */
export const toCoordinate = (move: Pick<Move, 'from' | 'to' | 'promotion'>): string =>
  `${getSquareName(move.from)}${getSquareName(move.to)}${
    move.promotion ? PROMOTION_LETTER[move.promotion] : ''
  }`;

/**
 * The browser's local storage, or `null` where there is none or it refuses to
 * be touched (some private browsing modes throw on access).
 */
export const browserStorage = (): Storage | null => {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
};

/**
 * Rebuilds a game by replaying its moves from where it began. Returns `null`
 * if the start position is malformed or any move is not legal where it was
 * played, rather than resuming a game that differs from the one saved.
 */
export const replayGame = (
  startFen: string,
  moves: string[],
  movesPerTurn = 1,
): ChessGame | null => {
  if (ChessGame.validateFEN(startFen) !== null) return null;
  const game = new ChessGame(startFen, { movesPerTurn });
  for (const text of moves) {
    const from = parseSquareName(text.slice(0, 2));
    const to = parseSquareName(text.slice(2, 4));
    const promotion = text.length > 4 ? PROMOTION_LETTERS[text[4]] : undefined;
    if (!from || !to || text.length > 5 || (text.length === 5 && !promotion)) return null;
    // `makeMove` would quietly make an unspecified promotion a queen; a stored
    // promotion must say what it was.
    if (!promotion && game.requiresPromotion(from, to)) return null;
    if (!game.makeMove(from, to, promotion)) return null;
  }
  return game;
};

/** Checks the shape of whatever was found in storage, which may be anything. */
const isSavedGame = (value: unknown): value is SavedGame => {
  if (typeof value !== 'object' || value === null) return false;
  const saved = value as Record<string, unknown>;
  return (
    saved.version === 1 &&
    typeof saved.startFen === 'string' &&
    Array.isArray(saved.moves) &&
    saved.moves.every((move) => typeof move === 'string') &&
    (saved.playerColor === 'white' || saved.playerColor === 'black') &&
    DIFFICULTIES.includes(saved.difficulty as Difficulty) &&
    typeof saved.winMode === 'boolean' &&
    (saved.movesPerTurn === undefined ||
      (Number.isInteger(saved.movesPerTurn) &&
        (saved.movesPerTurn as number) >= 1 &&
        (saved.movesPerTurn as number) <= MAX_MOVES_PER_TURN))
  );
};

/**
 * The saved game and the game rebuilt from it, or `null` when nothing usable
 * was saved. Anything unreadable is ignored rather than trusted: the worst a
 * corrupt save can do is start a fresh game.
 */
export const loadSavedGame = (
  storage: Storage | null = browserStorage(),
): { saved: SavedGame; game: ChessGame } | null => {
  try {
    const text = storage?.getItem(STORAGE_KEY);
    if (!text) return null;
    const saved: unknown = JSON.parse(text);
    if (!isSavedGame(saved)) return null;
    const game = replayGame(saved.startFen, saved.moves, saved.movesPerTurn ?? 1);
    return game ? { saved, game } : null;
  } catch {
    return null;
  }
};

/** Saves the game. A full or unavailable storage only means it is not kept. */
export const saveGame = (saved: SavedGame, storage: Storage | null = browserStorage()): void => {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(saved));
  } catch {
    // Nothing to do: the game carries on, it just will not survive a reload.
  }
};
