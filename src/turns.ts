import { Move, PieceColor } from './types';

/** One side's turn: a single move in ordinary chess, up to three in a multi-move game. */
export interface Turn {
  color: PieceColor;
  moves: Move[];
}

/**
 * Splits a game's moves into turns: each run of moves by the same side is one
 * turn. In ordinary chess that is simply one move each, so the move list, the
 * PGN and the move count read exactly as they always have.
 */
export const groupTurns = (moves: Move[]): Turn[] => {
  const turns: Turn[] = [];
  for (const move of moves) {
    const last = turns[turns.length - 1];
    if (last && last.color === move.piece.color) last.moves.push(move);
    else turns.push({ color: move.piece.color, moves: [move] });
  }
  return turns;
};

/** A numbered row of the move list: White's turn and Black's reply. */
export interface TurnRow {
  number: number;
  white?: Turn;
  black?: Turn;
}

/**
 * Pairs turns into numbered rows, White's first. A game that began with Black
 * to move opens with a row that has only Black's turn in it.
 */
export const turnRows = (moves: Move[], firstNumber = 1): TurnRow[] => {
  const rows: TurnRow[] = [];
  let number = firstNumber;
  for (const turn of groupTurns(moves)) {
    const last = rows[rows.length - 1];
    if (turn.color === 'black' && last && !last.black) {
      last.black = turn;
      number += 1;
    } else if (turn.color === 'black') {
      rows.push({ number, black: turn });
      number += 1;
    } else {
      rows.push({ number, white: turn });
    }
  }
  return rows;
};
