/// <reference lib="webworker" />
import { ChessGame } from './ChessGame';
import { ChessBot } from './ChessBot';
import { analysePosition } from './analysis';
import { BotAnalysis, BotRequest, BotResponse } from './botProtocol';

const bot = new ChessBot('medium');

self.onmessage = (event: MessageEvent<BotRequest>) => {
  const { id, kind, fen, difficulty, timeBudgetMs, history, progress } = event.data;
  const respond = (response: BotResponse) => {
    (self as DedicatedWorkerGlobalScope).postMessage(response);
  };

  try {
    if (kind === 'analyse') {
      const onProgress = progress
        ? (analysis: BotAnalysis) => respond({ id, kind: 'analyse-progress', analysis })
        : undefined;
      respond({ id, kind, analysis: analysePosition(fen, timeBudgetMs, history, onProgress) });
      return;
    }

    bot.setDifficulty(difficulty);
    const game = new ChessGame(fen, { trackRepetition: false });
    const move = bot.findBestMove(game, timeBudgetMs, history);
    respond({
      id,
      kind,
      move: move
        ? { from: move.from, to: move.to, promotion: move.promotion }
        : null,
    });
  } catch (error) {
    // Both shapes have to answer, or the caller waits forever on a promise.
    if (kind === 'analyse') respond({ id, kind, analysis: null, error: String(error) });
    else respond({ id, kind, move: null, error: String(error) });
  }
};
