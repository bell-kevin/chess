import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ChessBoard } from '../ChessBoard';
import { ChessGame } from '../ChessGame';

const render = (props: Partial<Parameters<typeof ChessBoard>[0]> = {}) =>
  renderToStaticMarkup(
    <ChessBoard
      gameState={new ChessGame().getGameState()}
      selected={null}
      candidateMoves={[]}
      disabled={false}
      hint={null}
      onSquareClick={() => {}}
      {...props}
    />,
  );

const count = (markup: string, pattern: RegExp) => (markup.match(pattern) ?? []).length;

describe('board markup', () => {
  it('is a grid of eight rows of eight cells, one button in each', () => {
    const markup = render();
    expect(count(markup, /role="grid"/g)).toBe(1);
    expect(count(markup, /role="row"/g)).toBe(8);
    expect(count(markup, /role="gridcell"/g)).toBe(64);
    expect(count(markup, /<button/g)).toBe(64);
  });

  it('draws each piece as an image and names it for screen readers', () => {
    const markup = render();
    expect(count(markup, /<img/g)).toBe(32);
    expect(markup).toContain('aria-label="e1, white king"');
    expect(markup).toContain('aria-label="d8, black queen"');
  });
});
