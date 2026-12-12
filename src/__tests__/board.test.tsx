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

describe('board orientation', () => {
  const squareOrder = (markup: string) =>
    [...markup.matchAll(/data-square="([a-h][1-8])"/g)].map((match) => match[1]);

  it("draws White's side at the bottom by default", () => {
    const order = squareOrder(render());
    expect(order[0]).toBe('a8');
    expect(order[63]).toBe('h1');
  });

  it("turns the board round when the player has Black", () => {
    const markup = render({ orientation: 'black' });
    const order = squareOrder(markup);
    // Black's view: h1 in the top left corner, a8 in the bottom right.
    expect(order[0]).toBe('h1');
    expect(order[7]).toBe('a1');
    expect(order[56]).toBe('h8');
    expect(order[63]).toBe('a8');
  });

  it("puts the ranks and files along Black's edges", () => {
    const markup = render({ orientation: 'black' });
    // Rank numbers run up the left edge (the h-file from Black's side) and
    // file letters along the bottom edge (the eighth rank).
    const h1 = markup.slice(markup.indexOf('data-square="h1"'), markup.indexOf('data-square="g1"'));
    expect(h1).toMatch(/board-coordinate[^>]*>1</);
    const a8 = markup.slice(markup.indexOf('data-square="a8"'));
    expect(a8).toMatch(/board-coordinate[^>]*>a</);
  });

  it("points win mode's arrow the right way on a turned board", () => {
    // g8 to f6, Black's knight: seen from Black's side it starts on the bottom
    // rank, second file from the left, and runs up and to the right.
    const markup = render({
      orientation: 'black',
      hint: { from: { row: 0, col: 6 }, to: { row: 2, col: 5 } },
    });
    const line = /<line[^>]*x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="([\d.]+)"/.exec(markup);
    expect(line).not.toBeNull();
    const [x1, y1, x2, y2] = line!.slice(1).map(Number);
    expect(x1).toBeGreaterThan(1);
    expect(x1).toBeLessThan(2);
    expect(y1).toBeGreaterThan(7);
    expect(x2).toBeGreaterThan(x1);
    expect(y2).toBeLessThan(y1);
  });
});
