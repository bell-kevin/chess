import { STARTING_FEN } from './ChessGame';
import { GameState, Move } from './types';

export type PgnResult = '1-0' | '0-1' | '1/2-1/2' | '*';

export interface PgnGame {
  /** Where the game began. A non-standard start is written as SetUp and FEN tags. */
  startFen: string;
  /** The moves played, each with its algebraic notation filled in. */
  moves: Move[];
  result: PgnResult;
  white: string;
  black: string;
  /** Defaults to today. */
  date?: Date;
  /** Where the game was played, normally the page's address. */
  site?: string;
}

/** The PGN result for a game as it stands: `*` while it is still going. */
export const pgnResult = (state: Pick<GameState, 'gameOver' | 'winner'>): PgnResult => {
  if (!state.gameOver) return '*';
  if (state.winner === 'white') return '1-0';
  if (state.winner === 'black') return '0-1';
  return '1/2-1/2';
};

const pad = (value: number) => String(value).padStart(2, '0');

/** Tag values are quoted, so a quote or backslash inside one must be escaped. */
const tag = (name: string, value: string) =>
  `[${name} "${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"]`;

/** Joins tokens with spaces, breaking lines before they pass 80 characters. */
const wrap = (tokens: string[]): string => {
  const lines: string[] = [];
  let line = '';
  for (const token of tokens) {
    if (line && line.length + 1 + token.length > 80) {
      lines.push(line);
      line = token;
    } else {
      line = line ? `${line} ${token}` : token;
    }
  }
  if (line) lines.push(line);
  return lines.join('\n');
};

/**
 * Writes a game as PGN, the format every chess site and program reads, so a
 * game can be taken elsewhere for analysis. Follows the export format: the
 * seven required tags in their fixed order, the start position when it is not
 * the standard one, and move text numbered from wherever the game began.
 */
export const toPGN = (game: PgnGame): string => {
  const date = game.date ?? new Date();
  const tags = [
    tag('Event', 'Casual game'),
    tag('Site', game.site ?? '?'),
    tag('Date', `${date.getFullYear()}.${pad(date.getMonth() + 1)}.${pad(date.getDate())}`),
    tag('Round', '-'),
    tag('White', game.white),
    tag('Black', game.black),
    tag('Result', game.result),
  ];
  const standardStart = game.startFen.trim() === STARTING_FEN;
  if (!standardStart) {
    tags.push(tag('SetUp', '1'), tag('FEN', game.startFen.trim()));
  }

  // Number the moves from the position the game began in, which may be
  // Black's turn and any move number.
  const fields = game.startFen.trim().split(/\s+/);
  let moveNumber = Number(fields[5] ?? 1) || 1;
  let whiteToMove = fields[1] !== 'b';
  const tokens: string[] = [];
  game.moves.forEach((move, index) => {
    if (whiteToMove) tokens.push(`${moveNumber}.`);
    else if (index === 0) tokens.push(`${moveNumber}...`);
    tokens.push(move.san ?? '?');
    if (!whiteToMove) moveNumber += 1;
    whiteToMove = !whiteToMove;
  });
  tokens.push(game.result);

  return `${tags.join('\n')}\n\n${wrap(tokens)}\n`;
};
