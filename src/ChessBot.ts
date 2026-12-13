import { ChessGame } from './ChessGame';
import { bookMove } from './openingBook';
import { Difficulty, Move, PieceColor, PieceType, PositionHashes } from './types';
import { PIECE_VALUES } from './utils';

/** Any score at or beyond this magnitude is a forced mate, not an evaluation. */
const MATE_SCORE = 100_000;
const MATE_THRESHOLD = MATE_SCORE - 1000;
/** Beyond any real score, mates included. A finite stand-in for infinity. */
const INF = 1_000_000;
const MAX_QUIESCENCE_PLY = 6;
/** Check extensions stop here, so a long run of checks cannot search forever. */
const MAX_EXTENSION_PLY = 48;

/**
 * How many times longer the search takes to finish one more ply than it took
 * to finish every ply so far: the typical value, used to decide whether the
 * next ply can finish within the time budget.
 */
const ITERATION_GROWTH = 4;
/**
 * The same for the selective search, which prunes and reduces so much of each
 * new ply that searching to one more ply takes about two and a half times as
 * long as searching to the last one did (1.7 to 4 times, measured from depth 4
 * on in opening and middlegame positions).
 */
const SELECTIVE_ITERATION_GROWTH = 2.5;

/**
 * Transposition table size. 2^18 entries is about 3.5 MB per search worker,
 * plenty for a few seconds of search and gentle enough for a phone.
 */
const TT_BITS = 18;
const TT_SIZE = 1 << TT_BITS;
const TT_MASK = TT_SIZE - 1;
const TT_EXACT = 1;
/** The stored score is a lower bound: the node failed high. */
const TT_LOWER = 2;
/** The stored score is an upper bound: the node failed low. */
const TT_UPPER = 3;

/**
 * Evaluation cache size: 2^16 entries, under a megabyte, keyed like the
 * transposition table. See `evaluate`.
 */
const EVAL_BITS = 16;
const EVAL_MASK = (1 << EVAL_BITS) - 1;

/** Move-ordering tiers. Each is far enough above the next that they never mix. */
const ORDER_HASH_MOVE = 10_000_000;
const ORDER_CAPTURE = 1_000_000;
const ORDER_PROMOTION = 900_000;
const ORDER_KILLER_1 = 800_000;
const ORDER_KILLER_2 = 700_000;
/** Quiet moves rank by history, capped so they always stay below killers. */
const HISTORY_CAP = 600_000;

/** Packs a move into one number (never 0) for the transposition table. */
const PROMOTION_CODE: Record<string, number> = { queen: 1, rook: 2, bishop: 3, knight: 4 };
const encodeMove = (move: Move): number =>
  1 +
  (move.from.row * 8 + move.from.col) +
  (move.to.row * 8 + move.to.col) * 64 +
  (move.promotion ? PROMOTION_CODE[move.promotion] : 0) * 4096;

/**
 * Piece-square tables, in board order: row 0 is rank 8, so they read the way a
 * board looks from White's side. Black uses the same tables mirrored vertically.
 * Values follow the Chess Programming Wiki's simplified evaluation function.
 */
const PST: Record<PieceType, number[][]> = {
  pawn: [
    [0, 0, 0, 0, 0, 0, 0, 0],
    [50, 50, 50, 50, 50, 50, 50, 50],
    [10, 10, 20, 30, 30, 20, 10, 10],
    [5, 5, 10, 25, 25, 10, 5, 5],
    [0, 0, 0, 20, 20, 0, 0, 0],
    [5, -5, -10, 0, 0, -10, -5, 5],
    [5, 10, 10, -20, -20, 10, 10, 5],
    [0, 0, 0, 0, 0, 0, 0, 0],
  ],
  knight: [
    [-50, -40, -30, -30, -30, -30, -40, -50],
    [-40, -20, 0, 0, 0, 0, -20, -40],
    [-30, 0, 10, 15, 15, 10, 0, -30],
    [-30, 5, 15, 20, 20, 15, 5, -30],
    [-30, 0, 15, 20, 20, 15, 0, -30],
    [-30, 5, 10, 15, 15, 10, 5, -30],
    [-40, -20, 0, 5, 5, 0, -20, -40],
    [-50, -40, -30, -30, -30, -30, -40, -50],
  ],
  bishop: [
    [-20, -10, -10, -10, -10, -10, -10, -20],
    [-10, 0, 0, 0, 0, 0, 0, -10],
    [-10, 0, 5, 10, 10, 5, 0, -10],
    [-10, 5, 5, 10, 10, 5, 5, -10],
    [-10, 0, 10, 10, 10, 10, 0, -10],
    [-10, 10, 10, 10, 10, 10, 10, -10],
    [-10, 5, 0, 0, 0, 0, 5, -10],
    [-20, -10, -10, -10, -10, -10, -10, -20],
  ],
  rook: [
    [0, 0, 0, 0, 0, 0, 0, 0],
    [5, 10, 10, 10, 10, 10, 10, 5],
    [-5, 0, 0, 0, 0, 0, 0, -5],
    [-5, 0, 0, 0, 0, 0, 0, -5],
    [-5, 0, 0, 0, 0, 0, 0, -5],
    [-5, 0, 0, 0, 0, 0, 0, -5],
    [-5, 0, 0, 0, 0, 0, 0, -5],
    [0, 0, 0, 5, 5, 0, 0, 0],
  ],
  queen: [
    [-20, -10, -10, -5, -5, -10, -10, -20],
    [-10, 0, 0, 0, 0, 0, 0, -10],
    [-10, 0, 5, 5, 5, 5, 0, -10],
    [-5, 0, 5, 5, 5, 5, 0, -5],
    [0, 0, 5, 5, 5, 5, 0, -5],
    [-10, 5, 5, 5, 5, 5, 0, -10],
    [-10, 0, 5, 0, 0, 0, 0, -10],
    [-20, -10, -10, -5, -5, -10, -10, -20],
  ],
  king: [
    [-30, -40, -40, -50, -50, -40, -40, -30],
    [-30, -40, -40, -50, -50, -40, -40, -30],
    [-30, -40, -40, -50, -50, -40, -40, -30],
    [-30, -40, -40, -50, -50, -40, -40, -30],
    [-20, -30, -30, -40, -40, -30, -30, -20],
    [-10, -20, -20, -20, -20, -20, -20, -10],
    [20, 20, 0, 0, 0, 0, 20, 20],
    [20, 30, 10, 0, 0, 10, 30, 20],
  ],
};

/** In the endgame the king should walk to the centre rather than hide. */
const KING_ENDGAME_PST: number[][] = [
  [-50, -40, -30, -20, -20, -30, -40, -50],
  [-30, -20, -10, 0, 0, -10, -20, -30],
  [-30, -10, 20, 30, 30, 20, -10, -30],
  [-30, -10, 30, 40, 40, 30, -10, -30],
  [-30, -10, 30, 40, 40, 30, -10, -30],
  [-30, -10, 20, 30, 30, 20, -10, -30],
  [-30, -30, 0, 0, 0, 0, -30, -30],
  [-50, -30, -30, -30, -30, -30, -30, -50],
];

/**
 * How far along the stronger side is in mating a bare king: ten points for each
 * step the bare king has been pushed from the centre, since mate only happens
 * at the edge, and four for each step closer the attacking king has come,
 * since it has to help. Squares are numbered `row * 8 + col`.
 */
const mopUpBonus = (bareKing: number, attackingKing: number): number => {
  const row = bareKing >> 3;
  const col = bareKing & 7;
  const fromCentre = Math.max(3 - row, row - 4) + Math.max(3 - col, col - 4);
  const apart =
    Math.abs(row - (attackingKing >> 3)) + Math.abs(col - (attackingKing & 7));
  return 10 * fromCentre + 4 * (14 - apart);
};

/** Piece types as table indices, for the flat tables below. */
const PIECE_CODE: Record<PieceType, number> = {
  pawn: 0,
  knight: 1,
  bishop: 2,
  rook: 3,
  queen: 4,
  king: 5,
};
const KING_CODE = PIECE_CODE.king;
const PIECE_TYPES: PieceType[] = ['pawn', 'knight', 'bishop', 'rook', 'queen', 'king'];

/**
 * Material plus piece-square value for every piece on every square, flattened
 * to `code * 64 + square` with squares numbered `row * 8 + col`. Black reads
 * the tables mirrored, so it gets its own copy rather than flipping the row on
 * every lookup. Built once, from `PST` and `KING_ENDGAME_PST` above.
 */
const WHITE_PIECE_SQUARE = new Int32Array(6 * 64);
const BLACK_PIECE_SQUARE = new Int32Array(6 * 64);
/** The king's material and endgame table, used once material runs low. */
const WHITE_KING_ENDGAME = new Int32Array(64);
const BLACK_KING_ENDGAME = new Int32Array(64);
for (const type of PIECE_TYPES) {
  for (let square = 0; square < 64; square++) {
    const row = square >> 3;
    const col = square & 7;
    const index = PIECE_CODE[type] * 64 + square;
    WHITE_PIECE_SQUARE[index] = PIECE_VALUES[type] + PST[type][row][col];
    BLACK_PIECE_SQUARE[index] = PIECE_VALUES[type] + PST[type][7 - row][col];
  }
}
for (let square = 0; square < 64; square++) {
  const row = square >> 3;
  const col = square & 7;
  WHITE_KING_ENDGAME[square] = PIECE_VALUES.king + KING_ENDGAME_PST[row][col];
  BLACK_KING_ENDGAME[square] = PIECE_VALUES.king + KING_ENDGAME_PST[7 - row][col];
}

/** The deepest any search goes; in practice the time budget stops it first. */
const MAX_SEARCH_DEPTH = 32;

interface DifficultyProfile {
  /** Hard ceiling on iterative deepening. */
  maxDepth: number;
  /** Wall-clock budget in milliseconds. */
  timeBudgetMs: number;
  useQuiescence: boolean;
  /**
   * How far below the best score a move may be and still get picked, in
   * centipawns. This is what makes the easier levels beatable without making
   * them play nonsense.
   */
  slackCentipawns: number;
  /** Probability of ignoring the search entirely and playing at random. */
  blunderChance: number;
  /**
   * Null-move pruning, late move reductions and check extensions: the search
   * spends its time on the lines that matter, and reaches several plies
   * deeper in the same time. Only the strongest level and win mode use them,
   * so the other levels play exactly as they are described.
   */
  selective: boolean;
}

const PROFILES: Record<Difficulty, DifficultyProfile> = {
  'very-easy': { maxDepth: 1, timeBudgetMs: 50, useQuiescence: false, slackCentipawns: Infinity, blunderChance: 1, selective: false },
  easy: { maxDepth: 1, timeBudgetMs: 150, useQuiescence: false, slackCentipawns: 250, blunderChance: 0.25, selective: false },
  // The step up from easy is a second ply: it answers its own move with your
  // best reply, so it stops hanging pieces outright. Without quiescence it
  // still stops counting after the first recapture, which is what keeps it
  // short of medium.
  casual: { maxDepth: 2, timeBudgetMs: 250, useQuiescence: false, slackCentipawns: 140, blunderChance: 0.12, selective: false },
  medium: { maxDepth: 2, timeBudgetMs: 400, useQuiescence: true, slackCentipawns: 60, blunderChance: 0.05, selective: false },
  hard: { maxDepth: 4, timeBudgetMs: 1200, useQuiescence: true, slackCentipawns: 0, blunderChance: 0, selective: false },
  // As deep as the time allows; the cap only matters in trivial positions.
  // Two seconds reach the depth three seconds did before the search was made
  // about 1.45 times faster (December 2026), so it plays as strongly, sooner.
  'very-hard': { maxDepth: MAX_SEARCH_DEPTH, timeBudgetMs: 2000, useQuiescence: true, slackCentipawns: 0, blunderChance: 0, selective: true },
};

/**
 * Win mode analyses at full strength whatever the game's difficulty is set to:
 * a hint is only worth showing if it is the best move on the board.
 */
const ANALYSIS_MAX_DEPTH = MAX_SEARCH_DEPTH;
/** Cut from 2.5 seconds for the same reason as Very Hard's budget. */
const ANALYSIS_TIME_BUDGET_MS = 1700;

/** Raised to unwind the search when the time budget runs out. */
class SearchTimeout extends Error {}

/** A root move with its score, and the line behind it while a PV is collected. */
interface RootResult {
  move: Move;
  score: number;
  line?: Move[];
}

/** What `analyse` reports back: the move to play and what it is worth. */
export interface Analysis {
  /** The move to play, taken from the caller's own legal move list. */
  move: Move;
  /** Centipawns from the side to move's point of view; positive favours them. */
  score: number;
  /**
   * Moves until mate: positive when the side to move gives it, negative when
   * they receive it, `null` when the search found no forced mate.
   */
  mateIn: number | null;
  /** The deepest iteration that ran to completion, 0 if none did. */
  depth: number;
  /** The principal variation, recommended move first. */
  line: Move[];
}

/** Reads a search score as a distance to mate, or `null` if it is not one. */
const toMateIn = (score: number): number | null => {
  if (score > MATE_THRESHOLD) return Math.ceil((MATE_SCORE - score) / 2);
  if (score < -MATE_THRESHOLD) return -Math.ceil((MATE_SCORE + score) / 2);
  return null;
};

export interface BotOptions {
  /** Injectable for deterministic tests. */
  random?: () => number;
  /** Overrides the profile's wall-clock budget. */
  timeBudgetMs?: number;
  /** Whether to open from the opening book. On by default. */
  useBook?: boolean;
  /**
   * Caps the search depth below the profile's own. With a generous time
   * budget this makes a time-limited level deterministic, for tests.
   */
  maxDepth?: number;
}

/**
 * A negamax search with alpha-beta pruning, principal variation search,
 * iterative deepening, quiescence and a transposition table, with moves
 * ordered by hash move, MVV-LVA, killers and history.
 *
 * The search runs directly on a private clone using make/unmake, so it never
 * touches the caller's game and never allocates a board per node.
 */
export class ChessBot {
  private difficulty: Difficulty;
  private readonly random: () => number;
  private readonly timeBudgetOverride?: number;
  private readonly useBook: boolean;
  private readonly maxDepthOverride?: number;

  private game!: ChessGame;
  /**
   * The hash of every position from the game's last capture or pawn move up to
   * the one being searched: first the game's own history, then the root at
   * `rootIndex`, then the moves of the search path, one entry per ply.
   */
  private pathLo: number[] = [];
  private pathHi: number[] = [];
  private rootIndex = 0;
  private deadline = 0;
  private searchStartedAt = 0;
  private budgetMs = 0;
  private nodes = 0;
  /** Whether this search prunes and extends selectively; see `DifficultyProfile`. */
  private selective = false;
  /** How much longer the next ply is expected to take than all before it. */
  private iterationGrowth = ITERATION_GROWTH;
  /** Two killer moves per ply: quiet moves that caused a cutoff at that depth. */
  private killers: (Move | null)[][] = [];
  /**
   * How often each quiet move (from-square x to-square) has caused a cutoff,
   * weighted by depth. Orders the quiet moves that are not killers.
   */
  private history = new Int32Array(64 * 64);
  /** Triangular table of principal variations: `pv[ply]` is the line from there. */
  private pv: Move[][] = [];
  /** Per-ply scratch space for move scores; see `scoreMoves`. */
  private moveScratch: Float64Array[] = [];
  /** Only `analyse` needs the line, so playing a move does not pay for it. */
  private collectPv = false;

  /**
   * The transposition table: what earlier searches learned about a position,
   * indexed by its hash. Iterative deepening revisits the same positions every
   * iteration and transpositions reach them by several move orders, so this
   * mostly saves searching them again - and its best move, tried first, is the
   * single best move-ordering hint there is. Allocated on first use.
   */
  private ttKey: Int32Array | null = null;
  private ttMove = new Int32Array(0);
  private ttScore = new Int32Array(0);
  private ttDepth = new Int8Array(0);
  private ttFlag = new Uint8Array(0);

  /** The evaluation cache; see `evaluate`. Allocated with the table. */
  private evalKey: Int32Array | null = null;
  private evalScore = new Int32Array(0);
  private evalFilled = new Uint8Array(0);

  /** Scratch space for `evaluate`, reused so it never allocates. */
  private readonly evalSquares = new Int8Array(64);
  private readonly whitePawnFiles = new Int8Array(8);
  private readonly blackPawnFiles = new Int8Array(8);
  /** Per file, the row of White's rearmost pawn (largest row), or -1. */
  private readonly whitePawnRearRow = new Int8Array(8);
  /** Per file, the row of Black's rearmost pawn (smallest row), or 8. */
  private readonly blackPawnRearRow = new Int8Array(8);

  constructor(difficulty: Difficulty = 'medium', options: BotOptions = {}) {
    this.difficulty = difficulty;
    this.random = options.random ?? Math.random;
    this.timeBudgetOverride = options.timeBudgetMs;
    this.useBook = options.useBook ?? true;
    this.maxDepthOverride = options.maxDepth;
  }

  public setDifficulty(difficulty: Difficulty): void {
    this.difficulty = difficulty;
  }

  public getDifficulty(): Difficulty {
    return this.difficulty;
  }

  /**
   * Picks a move for whichever side is to move. Returns `null` only when the
   * position has no legal moves at all. `timeBudgetMs` overrides the
   * difficulty's own budget for this call, which lets a slow device be given a
   * shorter leash without changing the difficulty.
   *
   * `history` is what the game went through to reach this position, so the
   * search can see repetitions coming. It defaults to the game's own record;
   * pass it explicitly for a game rebuilt from a FEN, which has none.
   */
  public findBestMove(
    game: ChessGame,
    timeBudgetMs?: number,
    history: PositionHashes = game.getRepetitionHistory(),
  ): Move | null {
    const profile = PROFILES[this.difficulty];
    const maxDepth = Math.min(profile.maxDepth, this.maxDepthOverride ?? Infinity);
    const rootMoves = game.getLegalMoves(game.getCurrentPlayer());
    if (rootMoves.length === 0) return null;
    if (rootMoves.length === 1) return rootMoves[0];

    if (this.difficulty === 'very-easy') {
      return this.pickRandom(rootMoves);
    }
    // In a known opening, play like a person rather than like a search.
    if (this.useBook) {
      const book = bookMove(game, this.random);
      if (book) return book;
    }
    if (profile.blunderChance > 0 && this.random() < profile.blunderChance) {
      return this.pickRandom(rootMoves);
    }

    this.prepareSearch(
      game,
      maxDepth,
      timeBudgetMs ?? this.timeBudgetOverride ?? profile.timeBudgetMs,
      history,
      profile.selective,
    );

    const searchMoves = this.orderMoves(
      this.game.getLegalMoves(this.game.getCurrentPlayer()),
      0,
    );
    let scored: RootResult[] = searchMoves.map((move, index) => ({
      move,
      // Descending so the heuristic order survives the first stable sort.
      score: -index,
    }));
    let searchCompleted = false;

    for (let depth = 1; depth <= maxDepth; depth++) {
      if (!this.canStartIteration()) break;
      try {
        // Only adopt a depth that finished: a partial iteration is unreliable.
        scored = this.searchRoot(
          depth,
          scored,
          profile.useQuiescence,
          profile.slackCentipawns,
        );
        searchCompleted = true;
      } catch (error) {
        if (error instanceof SearchTimeout) break;
        throw error;
      }
      // A forced mate is found; deeper search cannot improve on it.
      if (Math.abs(scored[0].score) > MATE_THRESHOLD) break;
    }

    // Without a completed iteration the scores are just the ordering heuristic,
    // so take its first move rather than sampling meaningless numbers.
    if (!searchCompleted) return this.toCallerMove(scored[0].move, rootMoves);

    const best = scored[0].score;
    const acceptable = scored.filter(
      (entry) => best - entry.score <= profile.slackCentipawns,
    );
    const chosen = this.pickRandom(acceptable.length ? acceptable : scored).move;

    return this.toCallerMove(chosen, rootMoves);
  }

  /**
   * The search ran on a clone, so map its result back onto the caller's own move
   * objects to keep piece identity meaningful for the UI.
   */
  private toCallerMove(chosen: Move, rootMoves: Move[]): Move {
    return rootMoves.find((move) => this.sameMove(move, chosen)) ?? rootMoves[0];
  }

  /**
   * Resets the per-search state. The search works on a private copy so an
   * aborted search can never leave the caller's game half-way through a move.
   */
  private prepareSearch(
    game: ChessGame,
    maxDepth: number,
    budgetMs: number,
    history: PositionHashes,
    selective: boolean,
  ): void {
    this.game = game.clone({ trackRepetition: false });
    this.selective = selective;
    this.iterationGrowth = selective ? SELECTIVE_ITERATION_GROWTH : ITERATION_GROWTH;
    this.pathLo = [...history.lo, this.game.getHashLo()];
    this.pathHi = [...history.hi, this.game.getHashHi()];
    this.rootIndex = history.lo.length;
    this.nodes = 0;
    this.searchStartedAt = Date.now();
    this.budgetMs = budgetMs;
    this.deadline = this.searchStartedAt + budgetMs;
    this.killers = Array.from({ length: maxDepth + MAX_QUIESCENCE_PLY + 2 }, () => [
      null,
      null,
    ]);
    this.history.fill(0);

    if (!this.ttKey) {
      this.ttKey = new Int32Array(TT_SIZE);
      this.ttMove = new Int32Array(TT_SIZE);
      this.ttScore = new Int32Array(TT_SIZE);
      this.ttDepth = new Int8Array(TT_SIZE);
      this.ttFlag = new Uint8Array(TT_SIZE);
      this.evalKey = new Int32Array(1 << EVAL_BITS);
      this.evalScore = new Int32Array(1 << EVAL_BITS);
      this.evalFilled = new Uint8Array(1 << EVAL_BITS);
    } else {
      // Every search starts from an empty table, so a bot's answer depends only
      // on the position it is given - never on what it was asked before.
      this.ttFlag.fill(0);
      this.evalFilled.fill(0);
    }
  }

  /**
   * Whether the next iteration of deepening is worth starting. Only completed
   * iterations count, so one that runs out of time is thrown away whole - and
   * finishing one more ply typically takes about four times as long as every
   * shallower ply put together (anywhere from two to eight times, measured on
   * opening and middlegame positions). Once a quarter of the budget is gone
   * the next ply would usually not finish, so the bot answers with the depth
   * already in hand rather than spend the rest of its budget on work it would
   * discard.
   */
  private canStartIteration(): boolean {
    const elapsed = Date.now() - this.searchStartedAt;
    return elapsed < this.budgetMs && elapsed * this.iterationGrowth <= this.budgetMs;
  }


  /**
   * Searches at full strength and reports what it found: the move to play, how
   * the position stands after it, and the line it expects to follow. Unlike
   * `findBestMove` this ignores the configured difficulty and never randomises
   * among near-equal moves - a hint that is only the bot's idea of a good move
   * would be worse than no hint at all.
   *
   * Returns `null` only when the position has no legal moves. `history` works
   * as it does for `findBestMove`.
   */
  public analyse(
    game: ChessGame,
    options: {
      maxDepth?: number;
      timeBudgetMs?: number;
      history?: PositionHashes;
      /**
       * Called with the best move so far each time a depth finishes, so a
       * caller can show a hint straight away and refine it as the search goes
       * deeper. The last call carries the same answer `analyse` returns.
       */
      onDepth?: (analysis: Analysis) => void;
    } = {},
  ): Analysis | null {
    const rootMoves = game.getLegalMoves(game.getCurrentPlayer());
    if (rootMoves.length === 0) return null;

    const maxDepth = options.maxDepth ?? this.maxDepthOverride ?? ANALYSIS_MAX_DEPTH;

    this.prepareSearch(
      game,
      maxDepth,
      options.timeBudgetMs ?? this.timeBudgetOverride ?? ANALYSIS_TIME_BUDGET_MS,
      options.history ?? game.getRepetitionHistory(),
      true,
    );
    this.pv = [];
    this.collectPv = true;

    let scored: RootResult[] = this.orderMoves(
      this.game.getLegalMoves(this.game.getCurrentPlayer()),
      0,
    ).map((move, index) => ({ move, score: -index, line: [move] }));
    let depthReached = 0;

    try {
      for (let depth = 1; depth <= maxDepth; depth++) {
        if (!this.canStartIteration()) break;
        try {
          // No slack: a hint only needs the best move and its exact score.
          scored = this.searchRoot(depth, scored, true, 0);
          depthReached = depth;
        } catch (error) {
          if (error instanceof SearchTimeout) break;
          throw error;
        }
        if (options.onDepth) {
          const best = scored[0];
          options.onDepth({
            move: this.toCallerMove(best.move, rootMoves),
            score: best.score,
            mateIn: toMateIn(best.score),
            depth,
            line: best.line ?? [best.move],
          });
        }
        // A forced mate is found; deeper search cannot improve on it.
        if (Math.abs(scored[0].score) > MATE_THRESHOLD) break;
      }
    } finally {
      this.collectPv = false;
    }

    const best = scored[0];
    // Without a completed iteration the score is just the ordering heuristic,
    // so report the static evaluation rather than a meaningless number.
    const searched = depthReached > 0;

    return {
      move: this.toCallerMove(best.move, rootMoves),
      score: searched ? best.score : this.evaluate(game.getCurrentPlayer(), game),
      mateIn: searched ? toMateIn(best.score) : null,
      depth: depthReached,
      line: best.line ?? [best.move],
    };
  }

  private pickRandom<T>(items: T[]): T {
    return items[Math.floor(this.random() * items.length) % items.length];
  }

  /**
   * One iteration of iterative deepening. Previous scores order the root moves,
   * which is where move ordering pays off most.
   *
   * The easier difficulties pick among every move within `slack` centipawns of
   * the best, so those moves need their real scores, not bounds: a move that
   * merely failed low against the best would otherwise report a tying bound and
   * could be picked although it loses. So every move whose score could still
   * land within `slack` of the best is searched for its exact score, and only
   * the rest are proven worse with a cheap zero-width search.
   *
   * Concretely, each move after the first is first tried against `floor`, one
   * below the lowest score that could still be picked. A move that fails low
   * there scores at most `floor` - strictly outside the slack of a best that
   * can only rise - so it can never be chosen, and its bound is good enough for
   * ordering the next iteration. A move that beats `floor` is searched again
   * with a window open above it, which returns its exact score.
   */
  private searchRoot(
    depth: number,
    previous: RootResult[],
    useQuiescence: boolean,
    slack: number,
  ): RootResult[] {
    const ordered = [...previous].sort((a, b) => b.score - a.score);
    const results: RootResult[] = [];
    let best = -INF;

    for (const { move } of ordered) {
      this.game.applyMove(move);
      let score: number;
      try {
        if (results.length === 0) {
          score = -this.negamax(depth - 1, -INF, INF, 1, useQuiescence);
        } else {
          const floor = Math.max(-INF, best - slack - 1);
          score = -this.negamax(depth - 1, -floor - 1, -floor, 1, useQuiescence);
          if (score > floor) {
            score = -this.negamax(depth - 1, -INF, -floor, 1, useQuiescence);
          }
        }
      } finally {
        this.game.revertMove();
      }
      if (score > best) best = score;
      results.push(
        this.collectPv ? { move, score, line: [move, ...this.pv[1]] } : { move, score },
      );
    }

    return results.sort((a, b) => b.score - a.score);
  }

  /**
   * Principal variation search: the first move (the one ordering believes is
   * best) gets the full window, and every later move only has to be shown to be
   * no better, which a zero-width window proves far more cheaply. The rare move
   * that turns out better is searched again with the full window.
   *
   * A selective search (see `DifficultyProfile`) adds three refinements:
   * - **Check extensions.** A side in check gets an extra ply, so a forcing
   *   sequence of checks is followed to its end rather than cut off halfway.
   * - **Null-move pruning.** If the side to move could pass and still beat
   *   `beta`, the opponent would never allow the position, so it is cut short.
   *   Skipped in check, on the principal variation, and when the side to move
   *   has fewer than two pieces besides pawns: those are the endings, king and
   *   rook against king among them, where having to move can genuinely be
   *   worse than passing (zugzwang), and passing would mislead the search.
   * - **Late move reductions.** Quiet moves that ordering ranked late are
   *   searched a ply or two shallower first, and searched again in full only
   *   if they turn out better than expected.
   */
  private negamax(
    depth: number,
    alpha: number,
    beta: number,
    ply: number,
    useQuiescence: boolean,
    allowNull = true,
  ): number {
    this.checkTime();
    // Cleared before any of this node's returns, so a parent that reads it back
    // after a losing move never picks up a sibling's stale line.
    if (this.collectPv) this.pv[ply] = [];

    const game = this.game;
    // Repetition is not tracked on the search clone, but the fifty-move rule and
    // dead positions are both cheap and worth knowing about.
    if (game.getHalfmoveClock() >= 100 || game.hasInsufficientMaterial()) {
      return 0;
    }
    if (this.isRepetition(ply)) return 0;

    const color = game.getCurrentPlayer();
    const inCheck = game.isKingInCheck(color);
    if (this.selective && inCheck && ply < MAX_EXTENSION_PLY) depth += 1;

    if (depth <= 0) {
      if (useQuiescence) return this.quiescence(alpha, beta, ply, 0);
      // Even a bare static evaluation has to recognise mate and stalemate.
      if (!game.hasLegalMove(color, inCheck)) {
        return inCheck ? -MATE_SCORE + ply : 0;
      }
      return this.evaluate(color);
    }

    // A zero-width window only asks "better or worse than alpha?". Wider ones
    // are on the principal variation, where the line itself matters, so the
    // table never short-cuts them.
    const isPv = beta - alpha > 1;
    const alphaOrig = alpha;
    const ttKey = this.ttKey!;
    const ttIndex = game.getHashLo() & TT_MASK;
    const hashHi = game.getHashHi();
    let hashMove = 0;
    if (this.ttFlag[ttIndex] !== 0 && ttKey[ttIndex] === hashHi) {
      hashMove = this.ttMove[ttIndex];
      if (!isPv && this.ttDepth[ttIndex] >= depth) {
        const stored = this.fromTableScore(this.ttScore[ttIndex], ply);
        const flag = this.ttFlag[ttIndex];
        if (
          flag === TT_EXACT ||
          (flag === TT_LOWER && stored >= beta) ||
          (flag === TT_UPPER && stored <= alpha)
        ) {
          return stored;
        }
      }
    }

    if (
      this.selective &&
      allowNull &&
      !isPv &&
      !inCheck &&
      depth >= 3 &&
      beta < MATE_THRESHOLD &&
      this.countPieces(color) >= 2 &&
      this.evaluate(color) >= beta
    ) {
      const reduction = depth >= 6 ? 3 : 2;
      game.applyNullMove();
      let score: number;
      try {
        // Two null moves in a row would just hand the turn back.
        score = -this.negamax(depth - 1 - reduction, -beta, -beta + 1, ply + 1, useQuiescence, false);
      } finally {
        game.revertNullMove();
      }
      // A mate found by passing is not a mate that has been proven.
      if (score >= beta) return score >= MATE_THRESHOLD ? beta : score;
    }

    // Moves are generated pseudo-legally and checked for legality only when
    // their turn comes: after a cutoff, the moves never reached are never
    // checked at all.
    const moves = game.generatePseudoLegalMoves(color);
    const moveCount = moves.length;
    const scores = this.scoreMoves(moves, ply, hashMove);
    const killers = this.killers[ply];

    let best = -INF;
    let bestMove = 0;
    let legal = 0;
    for (let i = 0; i < moveCount; i++) {
      const move = this.pickMove(moves, scores, i);
      if (game.leavesOwnKingInCheck(move, inCheck)) continue;
      legal += 1;

      const quiet = !move.capturedPiece && !move.promotion;
      let reduction = 0;
      if (
        this.selective &&
        depth >= 3 &&
        legal > 3 &&
        quiet &&
        !inCheck &&
        !(killers?.[0] && this.sameMove(killers[0], move)) &&
        !(killers?.[1] && this.sameMove(killers[1], move))
      ) {
        reduction = legal > 8 && depth >= 6 && !isPv ? 2 : 1;
      }

      game.applyMove(move);
      let score: number;
      try {
        // A move that gives check is forcing, so it is never searched short.
        if (reduction > 0 && game.isKingInCheck(game.getCurrentPlayer())) reduction = 0;

        if (legal === 1) {
          score = -this.negamax(depth - 1, -beta, -alpha, ply + 1, useQuiescence);
        } else {
          score = -this.negamax(depth - 1 - reduction, -alpha - 1, -alpha, ply + 1, useQuiescence);
          // A reduced move that beats alpha has earned its full depth.
          if (reduction > 0 && score > alpha) {
            score = -this.negamax(depth - 1, -alpha - 1, -alpha, ply + 1, useQuiescence);
          }
          if (score > alpha && score < beta) {
            score = -this.negamax(depth - 1, -beta, -alpha, ply + 1, useQuiescence);
          }
        }
      } finally {
        game.revertMove();
      }

      if (score > best) {
        best = score;
        bestMove = encodeMove(move);
      }
      if (score > alpha) {
        alpha = score;
        if (this.collectPv) this.pv[ply] = [move, ...this.pv[ply + 1]];
      }
      if (alpha >= beta) {
        if (quiet) {
          this.rememberKiller(move, ply);
          const slot = (move.from.row * 8 + move.from.col) * 64 + move.to.row * 8 + move.to.col;
          this.history[slot] = Math.min(HISTORY_CAP, this.history[slot] + depth * depth);
        }
        break;
      }
    }

    if (legal === 0) {
      // Prefer the fastest mate, and the slowest loss, by folding in the ply.
      return inCheck ? -MATE_SCORE + ply : 0;
    }

    // Keep the deepest result for a position; within one depth, the latest.
    if (this.ttFlag[ttIndex] === 0 || ttKey[ttIndex] !== hashHi || depth >= this.ttDepth[ttIndex]) {
      ttKey[ttIndex] = hashHi;
      this.ttMove[ttIndex] = bestMove;
      this.ttScore[ttIndex] = this.toTableScore(best, ply);
      this.ttDepth[ttIndex] = depth;
      this.ttFlag[ttIndex] =
        best <= alphaOrig ? TT_UPPER : best >= beta ? TT_LOWER : TT_EXACT;
    }

    return best;
  }

  /** How many pieces `color` has besides its king and pawns. */
  private countPieces(color: PieceColor): number {
    let count = 0;
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const piece = this.game.readSquare(row, col);
        if (piece && piece.color === color && piece.type !== 'pawn' && piece.type !== 'king') {
          count += 1;
        }
      }
    }
    return count;
  }

  /**
   * Records the position at `ply` on the search path and reports whether it has
   * already occurred, with the same side to move, since the last capture or
   * pawn move - in the game before the search began or earlier on this path.
   *
   * A single repeat is scored as a draw, as engines conventionally do: if
   * returning to a position was the best plan once it will be again, and the
   * game ends in threefold repetition. Without this the bot cannot see a
   * repetition coming, so a winning bot shuffles its pieces until the game is
   * drawn, and a losing one never looks for the draw.
   */
  private isRepetition(ply: number): boolean {
    const index = this.rootIndex + ply;
    const lo = this.game.getHashLo();
    const hi = this.game.getHashHi();
    this.pathLo[index] = lo;
    this.pathHi[index] = hi;

    // The same side is to move every second ply, and nothing from before the
    // last capture or pawn move can come back.
    const oldest = Math.max(0, index - this.game.getHalfmoveClock());
    for (let i = index - 2; i >= oldest; i -= 2) {
      if (this.pathLo[i] === lo && this.pathHi[i] === hi) return true;
    }
    return false;
  }

  /**
   * Mate scores count plies from the root, but a table entry can be reached at
   * any ply, so they are stored as distance from the position itself.
   */
  private toTableScore(score: number, ply: number): number {
    if (score > MATE_THRESHOLD) return score + ply;
    if (score < -MATE_THRESHOLD) return score - ply;
    return score;
  }

  private fromTableScore(score: number, ply: number): number {
    if (score > MATE_THRESHOLD) return score - ply;
    if (score < -MATE_THRESHOLD) return score + ply;
    return score;
  }

  /**
   * Extends the search along captures and promotions only, so the evaluation is
   * never taken in the middle of a trade. Without this the bot happily grabs a
   * pawn with its queen on the last ply of the search.
   */
  private quiescence(
    alpha: number,
    beta: number,
    ply: number,
    qDepth: number,
  ): number {
    this.checkTime();
    if (this.collectPv) this.pv[ply] = [];

    const game = this.game;
    const color = game.getCurrentPlayer();
    const inCheck = game.isKingInCheck(color);

    let candidates: Move[];
    let best: number;

    if (inCheck) {
      // Escaping check is forced, so every reply has to be considered there.
      // A copy, since picking moves reorders the list in place and this one
      // is the game's own cached list.
      candidates = game.getLegalMoves(color).slice();
      if (candidates.length === 0) return -MATE_SCORE + ply;
      if (qDepth >= MAX_QUIESCENCE_PLY) return this.evaluate(color);
      best = -INF;
    } else {
      // A position with no legal move is stalemate, whatever the material says.
      // One legal move is enough to rule that out. Before standing pat that
      // has to be settled here; otherwise a legal capture below settles it for
      // free, and only a node with none has to look further (after the loop).
      const standPat = this.evaluate(color);
      if (qDepth >= MAX_QUIESCENCE_PLY || standPat >= beta) {
        return game.hasLegalMove(color, false) ? standPat : 0;
      }
      // Standing pat leaves `pv[ply]` empty on purpose: the line ends here,
      // with the side to move declining to capture further.
      if (standPat > alpha) alpha = standPat;
      best = standPat;
      candidates = game.generatePseudoLegalCaptures(color);
    }

    const candidateCount = candidates.length;
    const scores = this.scoreMoves(candidates, ply, 0);
    let searched = false;
    for (let i = 0; i < candidateCount; i++) {
      const move = this.pickMove(candidates, scores, i);
      // Evasions are legal already; captures are checked as they come up.
      if (!inCheck && game.leavesOwnKingInCheck(move, false)) continue;
      searched = true;
      game.applyMove(move);
      let score: number;
      try {
        score = -this.quiescence(-beta, -alpha, ply + 1, qDepth + 1);
      } finally {
        game.revertMove();
      }
      if (score > best) best = score;
      if (score > alpha) {
        alpha = score;
        if (this.collectPv) this.pv[ply] = [move, ...this.pv[ply + 1]];
      }
      if (alpha >= beta) break;
    }

    // No legal capture was found, so the stalemate question is still open.
    if (!inCheck && !searched && !game.hasLegalMove(color, false)) return 0;

    return best;
  }

  private rememberKiller(move: Move, ply: number): void {
    const slot = this.killers[ply];
    if (!slot) return;
    if (slot[0] && this.sameMove(slot[0], move)) return;
    slot[1] = slot[0];
    slot[0] = move;
  }

  private sameMove(a: Move, b: Move): boolean {
    return (
      a.from.row === b.from.row &&
      a.from.col === b.from.col &&
      a.to.row === b.to.row &&
      a.to.col === b.to.col &&
      a.promotion === b.promotion
    );
  }

  /**
   * Orders the table's best move first, then captures by most-valuable-victim /
   * least-valuable-attacker, then promotions, then killer moves, then quiet
   * moves by history. Good ordering is what makes alpha-beta actually prune.
   *
   * Each move is scored once up front; scoring inside the comparator would
   * repeat the work on every comparison.
   */
  private orderMoves(moves: Move[], ply: number, hashMove = 0): Move[] {
    const killers = this.killers[ply] ?? [null, null];
    const count = moves.length;
    const scores = new Array<number>(count);
    const order = new Array<number>(count);
    for (let i = 0; i < count; i++) {
      scores[i] = this.moveScore(moves[i], killers, hashMove);
      order[i] = i;
    }
    // Ties keep generation order, as the stable sort this replaces did.
    order.sort((a, b) => scores[b] - scores[a] || a - b);
    const sorted = new Array<Move>(count);
    for (let i = 0; i < count; i++) sorted[i] = moves[order[i]];
    return sorted;
  }

  /**
   * Scores every move once, for `pickMove`. The scores live in a scratch array
   * kept per ply, so the search never allocates one per node; each slot also
   * records the move's place in the generated list, which breaks ties.
   */
  private scoreMoves(moves: Move[], ply: number, hashMove: number): Float64Array {
    const killers = this.killers[ply] ?? [null, null];
    const count = moves.length;
    let scratch = this.moveScratch[ply];
    if (!scratch || scratch.length < count * 2) {
      scratch = new Float64Array(Math.max(256, count * 2));
      this.moveScratch[ply] = scratch;
    }
    for (let i = 0; i < count; i++) {
      scratch[i] = this.moveScore(moves[i], killers, hashMove);
      scratch[count + i] = i;
    }
    return scratch;
  }

  /**
   * Moves the best of the moves not yet tried into slot `next` and returns it:
   * the highest score, and among equal scores the one generated first, which
   * is exactly the order a full sort would give. Picking one at a time is
   * cheaper than sorting, because most nodes stop after their first move or
   * two and never need the rest put in order.
   */
  private pickMove(moves: Move[], scratch: Float64Array, next: number): Move {
    const count = moves.length;
    let best = next;
    for (let j = next + 1; j < count; j++) {
      const diff = scratch[j] - scratch[best];
      if (diff > 0 || (diff === 0 && scratch[count + j] < scratch[count + best])) best = j;
    }
    if (best !== next) {
      const move = moves[best];
      moves[best] = moves[next];
      moves[next] = move;
      const score = scratch[best];
      scratch[best] = scratch[next];
      scratch[next] = score;
      const index = scratch[count + best];
      scratch[count + best] = scratch[count + next];
      scratch[count + next] = index;
    }
    return moves[next];
  }

  private moveScore(move: Move, killers: (Move | null)[], hashMove: number): number {
    if (hashMove !== 0 && encodeMove(move) === hashMove) return ORDER_HASH_MOVE;
    let score = 0;
    if (move.capturedPiece) {
      score +=
        ORDER_CAPTURE +
        PIECE_VALUES[move.capturedPiece.type] * 10 -
        PIECE_VALUES[move.piece.type];
    }
    if (move.promotion) score += ORDER_PROMOTION + PIECE_VALUES[move.promotion];
    if (move.castling) score += 500;
    if (!move.capturedPiece && !move.promotion) {
      if (killers[0] && this.sameMove(killers[0], move)) score += ORDER_KILLER_1;
      else if (killers[1] && this.sameMove(killers[1], move)) score += ORDER_KILLER_2;
      else {
        score +=
          this.history[
            (move.from.row * 8 + move.from.col) * 64 + move.to.row * 8 + move.to.col
          ];
      }
    }
    return score;
  }

  /**
   * Static evaluation from `color`'s point of view: material, piece-square
   * tables, bishop pair, pawn structure and, against a bare king, mop-up.
   * Positive means `color` is better.
   */
  public evaluate(color: PieceColor, game: ChessGame = this.game): number {
    // The search evaluates the same positions over and over - every iteration
    // of deepening revisits them, and quiescence reaches them by many move
    // orders - so its own positions are remembered by hash. The evaluation
    // depends on nothing but the pieces, so a remembered score is exact.
    if (game === this.game && this.evalKey) {
      const index = game.getHashLo() & EVAL_MASK;
      const hi = game.getHashHi();
      if (this.evalKey[index] === hi && this.evalFilled[index] === 1) {
        const stored = this.evalScore[index];
        return color === 'white' ? stored : -stored;
      }
      const score = this.evaluateWhite(game);
      this.evalKey[index] = hi;
      this.evalScore[index] = score;
      this.evalFilled[index] = 1;
      return color === 'white' ? score : -score;
    }
    const score = this.evaluateWhite(game);
    return color === 'white' ? score : -score;
  }

  /**
   * `evaluate` from White's point of view, worked out from scratch: material,
   * piece-square tables, bishop pair, pawn structure and mop-up.
   *
   * One pass over the board scores every piece but the pawns and kings, which
   * need the whole board seen first: pawn structure needs every pawn's file,
   * and which king table applies depends on how much material is left. Those
   * squares are noted and scored after the pass, from the flat tables built
   * at load time.
   */
  private evaluateWhite(game: ChessGame): number {
    let white = 0;
    let black = 0;
    let nonPawnMaterial = 0;
    let whiteBishops = 0;
    let blackBishops = 0;
    // For mop-up: where the kings stand and what else each side has left.
    let whiteKing = -1;
    let blackKing = -1;
    let whitePieces = 0;
    let blackPieces = 0;
    let whiteNonPawn = 0;
    let blackNonPawn = 0;

    // Pawn counts per file, for doubled and isolated pawns, and each side's
    // rearmost pawn per file, which settles whether an enemy pawn is passed
    // without walking the files ahead of it.
    const whiteFiles = this.whitePawnFiles;
    const blackFiles = this.blackPawnFiles;
    const whiteRear = this.whitePawnRearRow;
    const blackRear = this.blackPawnRearRow;
    whiteFiles.fill(0);
    blackFiles.fill(0);
    whiteRear.fill(-1);
    blackRear.fill(8);

    // Pawn squares for the second pass; a contrived FEN with more than sixteen
    // pawns per side still fits, since there are only 64 squares.
    const pawns = this.evalSquares;
    let pawnCount = 0;

    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const piece = game.readSquare(row, col);
        if (!piece) continue;
        const square = row * 8 + col;
        const isWhite = piece.color === 'white';
        const type = piece.type;

        if (type === 'pawn') {
          if (isWhite) {
            whitePieces += 1;
            whiteFiles[col] += 1;
            if (row > whiteRear[col]) whiteRear[col] = row;
            pawns[pawnCount++] = square;
          } else {
            blackPieces += 1;
            blackFiles[col] += 1;
            if (row < blackRear[col]) blackRear[col] = row;
            pawns[pawnCount++] = square + 64;
          }
        } else if (type === 'king') {
          if (isWhite) whiteKing = square;
          else blackKing = square;
        } else {
          const code = PIECE_CODE[type];
          const material = PIECE_VALUES[type];
          nonPawnMaterial += material;
          if (isWhite) {
            whitePieces += 1;
            whiteNonPawn += material;
            white += WHITE_PIECE_SQUARE[code * 64 + square];
            if (type === 'bishop') whiteBishops += 1;
          } else {
            blackPieces += 1;
            blackNonPawn += material;
            black += BLACK_PIECE_SQUARE[code * 64 + square];
            if (type === 'bishop') blackBishops += 1;
          }
        }
      }
    }

    // Below roughly a queen and a rook of non-pawn material each, king safety
    // stops mattering and king activity starts to.
    const isEndgame = nonPawnMaterial <= 2600;
    if (whiteKing >= 0) {
      white += isEndgame
        ? WHITE_KING_ENDGAME[whiteKing]
        : WHITE_PIECE_SQUARE[KING_CODE * 64 + whiteKing];
    }
    if (blackKing >= 0) {
      black += isEndgame
        ? BLACK_KING_ENDGAME[blackKing]
        : BLACK_PIECE_SQUARE[KING_CODE * 64 + blackKing];
    }

    for (let i = 0; i < pawnCount; i++) {
      const entry = pawns[i];
      const isWhite = entry < 64;
      const square = entry & 63;
      const row = square >> 3;
      const col = square & 7;
      let value = isWhite ? WHITE_PIECE_SQUARE[square] : BLACK_PIECE_SQUARE[square];

      const files = isWhite ? whiteFiles : blackFiles;
      if (files[col] > 1) value -= 12; // doubled
      const hasNeighbour =
        (col > 0 && files[col - 1] > 0) || (col < 7 && files[col + 1] > 0);
      if (!hasNeighbour) value -= 18; // isolated

      // Passed: no enemy pawn ahead of it on its own or an adjacent file.
      // White advances towards row 0, so a black pawn is ahead of it when its
      // row is smaller, and Black's rearmost pawn per file is the one to test.
      let passed = true;
      const from = col > 0 ? col - 1 : 0;
      const to = col < 7 ? col + 1 : 7;
      for (let c = from; c <= to; c++) {
        if (isWhite ? blackRear[c] < row : whiteRear[c] > row) {
          passed = false;
          break;
        }
      }
      if (passed) value += 12 * (isWhite ? 7 - row : row);

      if (isWhite) white += value;
      else black += value;
    }

    if (whiteBishops >= 2) white += 35;
    if (blackBishops >= 2) black += 35;

    // Mop-up. Against a bare king nothing above says how to make progress (the
    // endgame king table even pulls the lone king to the centre), so the search
    // shuffles until the game is drawn. Rewarding the stronger side for driving
    // the bare king to the edge, with its own king alongside, gives it the
    // plan. It needs a rook's worth of pieces to mate with; pawns alone are
    // better spent promoting than chasing.
    if (whiteKing >= 0 && blackKing >= 0) {
      if (blackPieces === 0 && whiteNonPawn >= PIECE_VALUES.rook) {
        white += mopUpBonus(blackKing, whiteKing);
      } else if (whitePieces === 0 && blackNonPawn >= PIECE_VALUES.rook) {
        black += mopUpBonus(whiteKing, blackKing);
      }
    }

    return white - black;
  }

  private checkTime(): void {
    this.nodes += 1;
    // Polling the clock every node is itself measurable, so sample it.
    if ((this.nodes & 1023) === 0 && Date.now() > this.deadline) {
      throw new SearchTimeout();
    }
  }
}
