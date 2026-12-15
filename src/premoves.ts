import { ChessGame } from './ChessGame';
import { Board, Piece, PieceColor, Position } from './types';
import { isSamePosition } from './utils';

/**
 * A move queued while the bot is thinking, to be played the moment it is the
 * player's turn again. A pawn that reaches the last rank this way becomes a
 * queen, as on other chess sites: there is no one to ask at the time.
 */
export interface Premove {
  from: Position;
  to: Position;
}

/** The most moves that can be queued ahead at once. */
export const MAX_PREMOVES = 10;

const inside = (row: number, col: number) => row >= 0 && row < 8 && col >= 0 && col < 8;

/**
 * The board as it will look once the queued moves are played, ignoring
 * whatever the bot does in between. This is what the player sees while
 * queueing, so the next premove can start where the last one ended.
 */
export const projectPremoves = (board: Board, premoves: Premove[]): Board => {
  const projected: Board = board.map((row) => row.map((piece) => (piece ? { ...piece } : null)));
  for (const { from, to } of premoves) {
    const piece = projected[from.row][from.col];
    if (!piece) continue;
    projected[from.row][from.col] = null;
    const lastRank = piece.color === 'white' ? 0 : 7;
    projected[to.row][to.col] =
      piece.type === 'pawn' && to.row === lastRank
        ? { type: 'queen', color: piece.color, hasMoved: true }
        : { ...piece, hasMoved: true };
    // A king going two squares sideways is castling, so the rook comes too.
    if (piece.type === 'king' && Math.abs(to.col - from.col) === 2) {
      const rookFrom = to.col > from.col ? 7 : 0;
      const rookTo = to.col > from.col ? 5 : 3;
      const rook = projected[from.row][rookFrom];
      projected[from.row][rookFrom] = null;
      projected[from.row][rookTo] = rook ? { ...rook, hasMoved: true } : null;
    }
  }
  return projected;
};

const KNIGHT_STEPS = [
  [-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1],
];
const KING_STEPS = [
  [-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1],
];
const ROOK_LINES = [[-1, 0], [1, 0], [0, -1], [0, 1]];
const BISHOP_LINES = [[-1, -1], [-1, 1], [1, -1], [1, 1]];

/**
 * Where the piece on `from` could be premoved to. Nobody knows yet what the
 * bot will play, so this goes by how the piece moves rather than by today's
 * legal moves: a pawn may premove a capture onto an empty square, and a
 * rook may premove past an enemy piece that could move out of its way. Only
 * the player's own pieces block, since those stay put. Whether the move is
 * really legal is checked when it comes to be played.
 */
export const premoveDestinations = (board: Board, from: Position): Position[] => {
  const piece: Piece | null = board[from.row][from.col];
  if (!piece) return [];
  const color: PieceColor = piece.color;
  const ownAt = (row: number, col: number) => board[row][col]?.color === color;
  const targets: Position[] = [];
  const add = (row: number, col: number) => {
    if (inside(row, col) && !ownAt(row, col)) targets.push({ row, col });
  };
  const slide = (lines: number[][]) => {
    for (const [dr, dc] of lines) {
      let row = from.row + dr;
      let col = from.col + dc;
      while (inside(row, col) && !ownAt(row, col)) {
        targets.push({ row, col });
        row += dr;
        col += dc;
      }
    }
  };

  switch (piece.type) {
    case 'knight':
      for (const [dr, dc] of KNIGHT_STEPS) add(from.row + dr, from.col + dc);
      break;
    case 'bishop':
      slide(BISHOP_LINES);
      break;
    case 'rook':
      slide(ROOK_LINES);
      break;
    case 'queen':
      slide([...ROOK_LINES, ...BISHOP_LINES]);
      break;
    case 'king': {
      for (const [dr, dc] of KING_STEPS) add(from.row + dr, from.col + dc);
      const homeRow = color === 'white' ? 7 : 0;
      if (!piece.hasMoved && from.row === homeRow && from.col === 4) {
        for (const [rookCol, between] of [
          [7, [5, 6]],
          [0, [1, 2, 3]],
        ] as const) {
          const rook = board[homeRow][rookCol];
          const clear = between.every((col) => !ownAt(homeRow, col));
          if (rook?.type === 'rook' && rook.color === color && !rook.hasMoved && clear) {
            targets.push({ row: homeRow, col: rookCol === 7 ? 6 : 2 });
          }
        }
      }
      break;
    }
    case 'pawn': {
      const step = color === 'white' ? -1 : 1;
      const startRow = color === 'white' ? 6 : 1;
      const one = from.row + step;
      if (inside(one, from.col) && !ownAt(one, from.col)) {
        targets.push({ row: one, col: from.col });
        const two = from.row + 2 * step;
        if (from.row === startRow && !ownAt(two, from.col)) {
          targets.push({ row: two, col: from.col });
        }
      }
      add(one, from.col - 1);
      add(one, from.col + 1);
      break;
    }
  }
  return targets;
};

/** Whether `to` is somewhere the piece on `from` may be premoved. */
export const canPremove = (board: Board, from: Position, to: Position): boolean =>
  premoveDestinations(board, from).some((target) => isSamePosition(target, to));

/**
 * Plays the first queued premove for `color` if it is legal now, and returns
 * the moves still queued after it. If it is not legal (the bot took the
 * piece, blocked the way, or gave check), nothing is played and the whole
 * queue is dropped, since every move after it was planned on the board it
 * would have made.
 */
export const playNextPremove = (
  game: ChessGame,
  premoves: Premove[],
  color: PieceColor,
): Premove[] => {
  const [next, ...rest] = premoves;
  if (!next || game.getCurrentPlayer() !== color) return [];
  const move = game
    .getLegalMovesFrom(next.from)
    .find(
      (candidate) =>
        isSamePosition(candidate.to, next.to) &&
        (!candidate.promotion || candidate.promotion === 'queen'),
    );
  if (!move) return [];
  game.makeMove(move.from, move.to, move.promotion);
  return rest;
};
