import { Analysis, ChessBot } from './ChessBot';
import { ChessGame } from './ChessGame';
import { BotAnalysis } from './botProtocol';
import { Move, PositionHashes } from './types';

/**
 * The shallowest depth worth showing as a hint while the search goes on. The
 * first few plies are done within milliseconds and can still change their mind,
 * so they are not worth flashing up.
 */
export const PROGRESS_MIN_DEPTH = 4;

/**
 * Works out the strongest move in a position and packages it for win mode.
 *
 * Shared by the worker and the in-process fallback so a hint means the same
 * thing either way. A fresh bot per call keeps two overlapping analyses from
 * sharing one search state.
 *
 * `history` is the game's positions since its last capture or pawn move, which
 * the FEN cannot carry; with it, the hint knows which moves would repeat one.
 */
export const analysePosition = (
  fen: string,
  timeBudgetMs?: number,
  history?: PositionHashes,
  /**
   * Called with the best move so far as each depth from `PROGRESS_MIN_DEPTH`
   * finishes, so win mode can show a hint long before the search is done.
   */
  onProgress?: (analysis: BotAnalysis) => void,
): BotAnalysis | null => {
  const game = new ChessGame(fen, { trackRepetition: false });
  const analysis = new ChessBot('very-hard').analyse(game, {
    timeBudgetMs,
    history,
    onDepth: onProgress
      ? (partial) => {
          if (partial.depth >= PROGRESS_MIN_DEPTH) onProgress(toBotAnalysis(fen, partial));
        }
      : undefined,
  });
  return analysis ? toBotAnalysis(fen, analysis) : null;
};

/** Packages a search result as plain data, with the line in notation. */
const toBotAnalysis = (fen: string, analysis: Analysis): BotAnalysis => {
  return {
    move: {
      from: analysis.move.from,
      to: analysis.move.to,
      promotion: analysis.move.promotion,
    },
    score: analysis.score,
    mateIn: analysis.mateIn,
    depth: analysis.depth,
    line: toNotation(fen, analysis.line),
  };
};

/**
 * Replays the line on a scratch game, which is what puts notation on each move.
 * A line that stops replaying is truncated rather than trusted: the tail of a
 * principal variation is only as good as the search that produced it.
 */
const toNotation = (fen: string, line: Move[]): string[] => {
  const game = new ChessGame(fen, { trackRepetition: false });
  const notation: string[] = [];

  for (const move of line) {
    const played = game.makeMove(move.from, move.to, move.promotion);
    if (!played?.san) break;
    notation.push(played.san);
  }

  return notation;
};
