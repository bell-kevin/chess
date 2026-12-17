import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ChessGame, STARTING_FEN } from '../ChessGame';
import { MoveHistory } from '../GamePanels';
import { isReviewing, positionAfter, reviewAt } from '../review';
import { parseSquareName } from '../utils';

/** Plays moves in coordinate form from a position and returns the game. */
const play = (fen: string, moves: string[]) => {
  const game = new ChessGame(fen);
  for (const text of moves) {
    const from = parseSquareName(text.slice(0, 2));
    const to = parseSquareName(text.slice(2, 4));
    if (!from || !to || !game.makeMove(from, to)) throw new Error(`illegal move ${text}`);
  }
  return game;
};

const OPENING = ['e2e4', 'e7e5', 'g1f3', 'b8c6'];

describe('reviewing earlier moves', () => {
  it('shows the board as it stood after the chosen move', () => {
    const history = play(STARTING_FEN, OPENING).getMoveHistory();
    const after2 = positionAfter(STARTING_FEN, history, 2);
    const expected = play(STARTING_FEN, OPENING.slice(0, 2)).getGameState();
    expect(after2?.board).toEqual(expected.board);
    expect(after2?.moveHistory.map((m) => m.san)).toEqual(['e4', 'e5']);
    expect(after2?.lastMove?.san).toBe('e5');
  });

  it('shows the position the game began in at ply 0', () => {
    const history = play(STARTING_FEN, OPENING).getMoveHistory();
    const start = positionAfter(STARTING_FEN, history, 0);
    expect(start?.board).toEqual(new ChessGame().getGameState().board);
    expect(start?.lastMove).toBeNull();
  });

  it('replays from a loaded position, not the standard start', () => {
    const fen = '8/8/4k3/8/8/4K3/4P3/8 w - - 0 30';
    const history = play(fen, ['e3d3', 'e6d5', 'e2e4']).getMoveHistory();
    const after1 = positionAfter(fen, history, 1);
    expect(after1?.board).toEqual(play(fen, ['e3d3']).getGameState().board);
  });

  it('treats the last move as the live game rather than a review', () => {
    const history = play(STARTING_FEN, OPENING).getMoveHistory();
    expect(reviewAt(history, OPENING.length)).toBeNull();
    expect(reviewAt(history, 3)).not.toBeNull();
  });

  it('keeps a review going when the game moves on, and ends it after an undo past it', () => {
    const before = play(STARTING_FEN, OPENING).getMoveHistory();
    const review = reviewAt(before, 2);
    const longer = play(STARTING_FEN, [...OPENING, 'f1b5']).getMoveHistory();
    expect(isReviewing(review, longer)).toBe(true);
    const undone = play(STARTING_FEN, ['e2e4']).getMoveHistory();
    expect(isReviewing(review, undone)).toBe(false);
  });

  it('ends a review when the moves that led there change', () => {
    const before = play(STARTING_FEN, OPENING).getMoveHistory();
    const review = reviewAt(before, 2);
    const other = play(STARTING_FEN, ['d2d4', 'd7d5', 'g1f3', 'g8f6']).getMoveHistory();
    expect(isReviewing(review, other)).toBe(false);
  });

  it('makes each move in the list a button and marks the one shown', () => {
    const history = play(STARTING_FEN, OPENING).getMoveHistory();
    const markup = renderToStaticMarkup(
      <MoveHistory
        moveHistory={history}
        startFen={STARTING_FEN}
        viewingPly={2}
        onSelectPly={() => {}}
      />,
    );
    expect(markup.match(/<button/g)).toHaveLength(4);
    expect(markup).toMatch(/aria-current="step"[^>]*>e5</);
  });

  it('marks the last move as shown when no earlier one is picked', () => {
    const history = play(STARTING_FEN, OPENING).getMoveHistory();
    const markup = renderToStaticMarkup(
      <MoveHistory moveHistory={history} startFen={STARTING_FEN} onSelectPly={() => {}} />,
    );
    expect(markup).toMatch(/aria-current="step"[^>]*>Nc6</);
  });
});
