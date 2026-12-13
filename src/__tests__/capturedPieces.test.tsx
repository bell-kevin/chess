import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CapturedPieces } from '../GamePanels';
import { Move, PieceType } from '../types';

/** Only the captured piece matters to the tray, so the rest of each move is filler. */
const capture = (type: PieceType, color: 'white' | 'black' = 'white'): Move =>
  ({ capturedPiece: { type, color } }) as unknown as Move;

const count = (markup: string, pattern: RegExp) => (markup.match(pattern) ?? []).length;

describe('captured pieces tray', () => {
  it('draws one picture per kind of piece, with a count, so a full set stays narrow', () => {
    const moves = [
      ...Array.from({ length: 8 }, () => capture('pawn')),
      capture('queen'),
      capture('queen'),
      capture('rook'),
    ];
    const markup = renderToStaticMarkup(<CapturedPieces moveHistory={moves} color="white" />);
    expect(count(markup, /<img/g)).toBe(3);
    expect(markup).toContain('>8<');
    expect(markup).toContain('>2<');
    // Every lost piece is still named for screen readers.
    expect(markup).toContain('white has lost: queen, queen, rook, pawn');
  });

  it('shows no count beside a piece lost only once', () => {
    const markup = renderToStaticMarkup(
      <CapturedPieces moveHistory={[capture('knight', 'black')]} color="black" />,
    );
    expect(count(markup, /<img/g)).toBe(1);
    expect(markup).not.toMatch(/>1</);
  });
});
