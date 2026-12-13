import { describe, expect, it } from 'vitest';
import { PROGRESS_MIN_DEPTH } from '../analysis';
import { BotAnalysis } from '../botProtocol';
import { createBotRunner } from '../botRunner';
import { ChessBot } from '../ChessBot';
import { ChessGame, STARTING_FEN } from '../ChessGame';
import { getSquareName } from '../utils';
import { shuffleBack } from './helpers';

/**
 * There is no `Worker` under vitest, so these exercise the in-process path the
 * runner falls back to - which is the same code an old WebView would take.
 */
describe('bot runner', () => {
  const MATE_IN_ONE = '6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1';

  it('serves hints and bot moves without either shadowing the other', async () => {
    const runner = createBotRunner();

    const hint = await runner.requestAnalysis(MATE_IN_ONE, { timeBudgetMs: 200 });
    expect(hint).not.toBeNull();
    expect(getSquareName(hint!.move.from)).toBe('a1');
    expect(getSquareName(hint!.move.to)).toBe('a8');
    expect(hint!.line[0]).toBe('Ra8#');

    // The two are tracked apart, so asking for a hint must never leave the
    // bot's own reply looking stale - that would strand the board on its turn.
    const move = await runner.requestMove(MATE_IN_ONE, 'hard', { timeBudgetMs: 200 });
    expect(move).not.toBeNull();

    runner.dispose();
  });

  it('shows the best hint so far before the search is done', async () => {
    const runner = createBotRunner();
    const depths: number[] = [];
    let latest: BotAnalysis | null = null;

    const hint = await runner.requestAnalysis(STARTING_FEN, {
      timeBudgetMs: 300,
      onProgress: (analysis) => {
        depths.push(analysis.depth);
        latest = analysis;
      },
    });

    // Nothing too shallow to trust, deeper each time, and the last one is
    // the answer itself.
    expect(depths.length).toBeGreaterThan(0);
    expect(depths[0]).toBe(PROGRESS_MIN_DEPTH);
    expect(depths).toEqual([...depths].sort((a, b) => a - b));
    expect(latest).toEqual(hint);

    runner.dispose();
  });

  it('drops a superseded request rather than answering for an old board', async () => {
    const runner = createBotRunner();

    const stale = runner.requestMove(STARTING_FEN, 'medium', { timeBudgetMs: 50 });
    const current = runner.requestMove(MATE_IN_ONE, 'medium', { timeBudgetMs: 50 });

    expect(await stale).toBeNull();
    expect(await current).not.toBeNull();

    runner.dispose();
  });

  it("carries the game's history to the search", async () => {
    // King and rook against king, Black to move and winning.
    const winning = '8/8/8/3k4/8/8/4K3/r7 b - - 0 1';
    const favourite = new ChessBot('hard').findBestMove(new ChessGame(winning))!;
    const game = new ChessGame(winning);
    shuffleBack(game, favourite);

    // The FEN alone cannot show that the favourite now repeats a position.
    const runner = createBotRunner();
    const move = await runner.requestMove(game.toFEN(), 'hard', {
      history: game.getRepetitionHistory(),
    });
    expect(move).not.toBeNull();
    expect(game.makeMove(move!.from, move!.to, move!.promotion)?.san).not.toBe(
      new ChessGame(winning).makeMove(favourite.from, favourite.to)?.san,
    );

    runner.dispose();
  });

  it('resolves whatever is outstanding when it is disposed', async () => {
    const runner = createBotRunner();
    const move = runner.requestMove(STARTING_FEN, 'medium', { timeBudgetMs: 50 });
    const hint = runner.requestAnalysis(STARTING_FEN, { timeBudgetMs: 50 });

    runner.dispose();

    expect(await move).toBeNull();
    expect(await hint).toBeNull();
  });
});
