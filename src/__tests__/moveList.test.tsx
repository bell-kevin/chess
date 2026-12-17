import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { STARTING_FEN } from '../ChessGame';
import { MoveHistory } from '../GamePanels';
import { pairMoves } from '../moveList';
import { Move } from '../types';

/** Only the notation matters to the move list, so the rest of each move is filler. */
const move = (san: string): Move => ({ san }) as unknown as Move;

const BLACK_TO_MOVE_AT_12 = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 3 12';
const WHITE_TO_MOVE_AT_30 = '8/8/4k3/8/8/4K3/4P3/8 w - - 0 30';

describe('move list', () => {
  it('numbers a game from the standard start in the usual way', () => {
    const pairs = pairMoves([move('e4'), move('e5'), move('Nf3')], STARTING_FEN);
    expect(pairs).toEqual([
      { number: 1, white: move('e4'), black: move('e5') },
      { number: 2, white: move('Nf3') },
    ]);
  });

  it("puts Black's first move in Black's column when a loaded game starts on Black's turn", () => {
    const pairs = pairMoves([move('Nf6'), move('Nc3'), move('Bb4')], BLACK_TO_MOVE_AT_12);
    expect(pairs).toEqual([
      { number: 12, black: move('Nf6') },
      { number: 13, white: move('Nc3'), black: move('Bb4') },
    ]);
  });

  it("numbers from a loaded game's move number", () => {
    const pairs = pairMoves([move('Kd3'), move('Kd5')], WHITE_TO_MOVE_AT_30);
    expect(pairs).toEqual([{ number: 30, white: move('Kd3'), black: move('Kd5') }]);
  });

  it("shows an ellipsis in White's column for a row that starts with Black", () => {
    const markup = renderToStaticMarkup(
      <MoveHistory moveHistory={[move('Nf6')]} startFen={BLACK_TO_MOVE_AT_12} />,
    );
    expect(markup).toContain('12.');
    expect(markup).toContain('…');
    expect(markup).toContain('Nf6');
  });

  it('counts each move number once for the result summary', () => {
    expect(pairMoves([], STARTING_FEN)).toHaveLength(0);
    // Black's move at 12, then a full move at 13: two move numbers.
    expect(pairMoves([move('Nf6'), move('Nc3'), move('Bb4')], BLACK_TO_MOVE_AT_12)).toHaveLength(2);
  });
});
