import {
  Board,
  CastlingRights,
  GameResult,
  GameState,
  Move,
  Piece,
  PieceColor,
  PieceType,
  Position,
  PositionHashes,
  PromotionPiece,
} from './types';
import {
  copyBoard,
  createEmptyBoard,
  FILES,
  getOppositeColor,
  getSquareName,
  isSamePosition,
  isValidPosition,
  parseSquareName,
} from './utils';

const KNIGHT_OFFSETS = [
  [-2, -1], [-2, 1], [-1, -2], [-1, 2],
  [1, -2], [1, 2], [2, -1], [2, 1],
] as const;

const KING_OFFSETS = [
  [-1, -1], [-1, 0], [-1, 1], [0, -1],
  [0, 1], [1, -1], [1, 0], [1, 1],
] as const;

const ROOK_DIRECTIONS = [[0, 1], [0, -1], [1, 0], [-1, 0]] as const;
const BISHOP_DIRECTIONS = [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const;

type Offsets = readonly (readonly [number, number])[];

// Flat copies of the offsets for `isSquareAttacked`, the hottest function in
// the search: indexed loops over plain arrays avoid the iterator and the
// destructuring a `for...of` over tuples costs on every call.
const KNIGHT_DR = KNIGHT_OFFSETS.map(([dr]) => dr);
const KNIGHT_DC = KNIGHT_OFFSETS.map(([, dc]) => dc);
const KING_DR = KING_OFFSETS.map(([dr]) => dr);
const KING_DC = KING_OFFSETS.map(([, dc]) => dc);
const ROOK_DR = ROOK_DIRECTIONS.map(([dr]) => dr);
const ROOK_DC = ROOK_DIRECTIONS.map(([, dc]) => dc);
const BISHOP_DR = BISHOP_DIRECTIONS.map(([dr]) => dr);
const BISHOP_DC = BISHOP_DIRECTIONS.map(([, dc]) => dc);

// ------------------------------------------------------------ hashing ----

/**
 * Zobrist keys: one random number per piece per square, plus the side to move,
 * castling rights and en passant file. XOR-ing together the keys for whatever
 * is on the board gives a position a near-unique 64-bit fingerprint (kept as
 * two 32-bit halves), and a move only has to XOR in what it changed. The
 * search's transposition table is keyed on it.
 *
 * The generator is seeded so a given position always hashes the same way,
 * which keeps the bot's play reproducible.
 */
const PIECE_INDEX: Record<PieceType, number> = {
  pawn: 0, knight: 1, bishop: 2, rook: 3, queen: 4, king: 5,
};

const ZOBRIST = (() => {
  // A Weyl sequence through MurmurHash3's finaliser. The halves have to be
  // unrelated: with a linear generator such as xorshift, each `hi` key is a
  // fixed linear function of the `lo` key drawn just before it, so every hash
  // has `hi` = f(`lo`) and the 64-bit fingerprint carries only 32 bits. The
  // multiplications here break that link.
  let state = 0;
  const next = () => {
    state = (state + 0x9e3779b9) | 0;
    let z = state;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
    return (z ^ (z >>> 16)) | 0;
  };
  const fill = (length: number) => {
    const lo = new Int32Array(length);
    const hi = new Int32Array(length);
    for (let i = 0; i < length; i++) {
      lo[i] = next();
      hi[i] = next();
    }
    return { lo, hi };
  };
  return {
    // [colour * 6 + piece] * 64 + square
    pieces: fill(12 * 64),
    // Indexed by the four castling rights packed into a nibble.
    castling: fill(16),
    enPassantFile: fill(8),
    side: fill(1),
  };
})();

const pieceKeyIndex = (piece: Piece, row: number, col: number): number =>
  ((piece.color === 'white' ? 0 : 6) + PIECE_INDEX[piece.type]) * 64 + row * 8 + col;

const castlingIndex = (rights: CastlingRights): number =>
  (rights.whiteKingside ? 1 : 0) |
  (rights.whiteQueenside ? 2 : 0) |
  (rights.blackKingside ? 4 : 0) |
  (rights.blackQueenside ? 8 : 0);

const PROMOTION_PIECES: PromotionPiece[] = ['queen', 'rook', 'bishop', 'knight'];

const FEN_TO_PIECE: Record<string, PieceType> = {
  k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn',
};
const PIECE_TO_FEN: Record<PieceType, string> = {
  king: 'k', queen: 'q', rook: 'r', bishop: 'b', knight: 'n', pawn: 'p',
};
const SAN_LETTER: Record<PieceType, string> = {
  king: 'K', queen: 'Q', rook: 'R', bishop: 'B', knight: 'N', pawn: '',
};

export const STARTING_FEN =
  'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

/** Everything needed to take a move back and restore the exact prior position. */
interface UndoRecord {
  move: Move;
  movedPiece: Piece;
  movedPieceHadMoved: boolean;
  captured: Piece | null;
  capturedAt: Position | null;
  rook: Piece | null;
  rookFrom: Position | null;
  rookTo: Position | null;
  rookHadMoved: boolean;
  castlingRights: CastlingRights;
  enPassantTarget: Position | null;
  halfmoveClock: number;
  fullmoveNumber: number;
  positionKey: string | null;
  hashLo: number;
  hashHi: number;
  /** The multi-move turn counters as they stood before the move. */
  movesLeftInTurn: number;
  movesThisTurn: number;
}

/** The most moves a side may make in one turn in a multi-move game. */
export const MAX_MOVES_PER_TURN = 3;

/** Clamps a requested number of moves per turn to what the game supports. */
export const normaliseMovesPerTurn = (value: unknown): number => {
  const count = Math.floor(Number(value));
  if (!Number.isFinite(count) || count < 1) return 1;
  return Math.min(count, MAX_MOVES_PER_TURN);
};

export interface ChessGameOptions {
  trackRepetition?: boolean;
  /**
   * How many moves a side makes before the other side moves: 1 for ordinary
   * chess, 2 or 3 for a multi-move game. See `makeMove` for the rules.
   */
  movesPerTurn?: number;
}

/**
 * A complete chess rules implementation: castling, en passant, under-promotion,
 * and every draw condition (stalemate, insufficient material, the fifty-move
 * rule and threefold repetition).
 *
 * The engine holds only the position. Selection, dialogs and other view state
 * live in the UI layer, so a `ChessGame` can be cloned and searched freely
 * without a React component observing half-applied moves.
 */
export class ChessGame {
  private board: Board;
  private currentPlayer: PieceColor;
  private castlingRights: CastlingRights;
  private enPassantTarget: Position | null;
  private halfmoveClock: number;
  private fullmoveNumber: number;

  private moveHistory: Move[] = [];
  private undoStack: UndoRecord[] = [];
  /** What `applyNullMove` changed, for `revertNullMove` to put back. */
  private nullStack: {
    enPassantTarget: Position | null;
    halfmoveClock: number;
    hashLo: number;
    hashHi: number;
  }[] = [];

  /** Cached king squares so check tests never have to scan the board. */
  private kingPositions: Record<PieceColor, Position | null> = {
    white: null,
    black: null,
  };

  /**
   * Repetition bookkeeping is skipped for search clones: it costs a board
   * serialisation per node and the extra strength is not worth it here.
   */
  private trackRepetition: boolean;
  private positionCounts = new Map<string, number>();

  private legalMoveCache: Move[] | null = null;
  private legalMoveCacheColor: PieceColor | null = null;

  /** The two halves of the position's Zobrist hash, kept up to date by every move. */
  private hashLo = 0;
  private hashHi = 0;

  /** Moves a side makes per turn; 1 is ordinary chess. */
  private movesPerTurn: number;
  /** Moves the side to move may still make before the turn passes. */
  private movesLeftInTurn = 1;
  /** How many moves the current turn allows in all (the game's first has one). */
  private movesThisTurn = 1;

  constructor(fen: string = STARTING_FEN, options: ChessGameOptions = {}) {
    this.trackRepetition = options.trackRepetition ?? true;
    this.movesPerTurn = normaliseMovesPerTurn(options.movesPerTurn ?? 1);
    const parsed = ChessGame.parseFEN(fen);
    this.board = parsed.board;
    this.currentPlayer = parsed.currentPlayer;
    this.castlingRights = parsed.castlingRights;
    this.enPassantTarget = parsed.enPassantTarget;
    this.halfmoveClock = parsed.halfmoveClock;
    this.fullmoveNumber = parsed.fullmoveNumber;
    this.refreshKingPositions();
    this.refreshHash();
    if (this.trackRepetition) {
      this.positionCounts.set(this.getPositionKey(), 1);
    }
  }

  // ---------------------------------------------------------------- FEN ----

  /**
   * Checks a FEN before it is played from, and says what is wrong with it in
   * words a player can act on, or returns `null` if it is a position a game
   * can start from. The constructor itself is lenient, since it only ever sees
   * FENs this engine wrote; this is for ones a person pasted in.
   *
   * Beyond the format, a position is refused if it could never arise in a
   * game in a way that would break the rules engine: a missing or extra king,
   * a pawn on the first or last rank, castling rights without the king and
   * rook at home, an en passant square with no pawn that could just have
   * double-stepped past it, or the side that has just moved left in check.
   */
  public static validateFEN(fen: string): string | null {
    const fields = fen.trim().split(/\s+/);
    if (fields.length < 4 || fields.length > 6) {
      return 'A FEN has six parts separated by spaces: the pieces, the side to move, castling rights, the en passant square and the two move counters.';
    }
    const [placement, active, castling, enPassant, halfmove, fullmove] = fields;

    const ranks = placement.split('/');
    if (ranks.length !== 8) return 'The pieces need eight ranks, separated by slashes.';
    const counts: Record<string, number> = {};
    for (let i = 0; i < 8; i++) {
      let squares = 0;
      for (const char of ranks[i]) {
        if (char >= '1' && char <= '8') {
          squares += Number(char);
        } else if ('pnbrqkPNBRQK'.includes(char)) {
          squares += 1;
          counts[char] = (counts[char] ?? 0) + 1;
          if ((char === 'p' || char === 'P') && (i === 0 || i === 7)) {
            return 'A pawn cannot stand on the first or last rank.';
          }
        } else {
          return `"${char}" is not a piece. Use KQRBNP for White and kqrbnp for Black.`;
        }
      }
      if (squares !== 8) return `Rank ${8 - i} has ${squares} squares instead of eight.`;
    }
    if (counts.K !== 1 || counts.k !== 1) return 'Each side needs exactly one king.';
    for (const [side, pieces] of [['White', 'PNBRQK'], ['Black', 'pnbrqk']] as const) {
      const total = [...pieces].reduce((sum, piece) => sum + (counts[piece] ?? 0), 0);
      const pawns = counts[pieces[0]] ?? 0;
      if (pawns > 8 || total > 16) return `${side} has more pieces than a game can have.`;
    }

    if (active !== 'w' && active !== 'b') return 'The side to move must be w or b.';

    if (castling !== '-' && !/^K?Q?k?q?$/.test(castling)) {
      return 'Castling rights must be - or some of KQkq, in that order.';
    }
    const at = (square: string) => {
      const pos = parseSquareName(square);
      const rank = ranks[pos!.row];
      let col = 0;
      for (const char of rank) {
        if (char >= '1' && char <= '8') {
          col += Number(char);
        } else {
          if (col === pos!.col) return char;
          col += 1;
        }
        if (col > pos!.col) return null;
      }
      return null;
    };
    const castlingNeeds: Record<string, [string, string, string]> = {
      K: ['e1', 'h1', 'White kingside'],
      Q: ['e1', 'a1', 'White queenside'],
      k: ['e8', 'h8', 'Black kingside'],
      q: ['e8', 'a8', 'Black queenside'],
    };
    for (const right of castling === '-' ? [] : [...castling]) {
      const [kingSquare, rookSquare, name] = castlingNeeds[right];
      const white = right === right.toUpperCase();
      if (at(kingSquare) !== (white ? 'K' : 'k') || at(rookSquare) !== (white ? 'R' : 'r')) {
        return `${name} castling needs the king on ${kingSquare} and a rook on ${rookSquare}.`;
      }
    }

    if (enPassant !== '-') {
      const square = parseSquareName(enPassant);
      const rank = active === 'w' ? 6 : 3;
      if (!square || 8 - square.row !== rank) {
        return `The en passant square must be - or a square on rank ${rank}.`;
      }
      // The pawn that just double-stepped stands one square past it, and the
      // square it set off from and the one it skipped are both empty.
      const file = enPassant[0];
      const pawnSquare = `${file}${active === 'w' ? 5 : 4}`;
      const startSquare = `${file}${active === 'w' ? 7 : 2}`;
      if (
        at(pawnSquare) !== (active === 'w' ? 'p' : 'P') ||
        at(enPassant) !== null ||
        at(startSquare) !== null
      ) {
        return `En passant on ${enPassant} needs a pawn that has just moved two squares past it.`;
      }
    }

    for (const [counter, name] of [[halfmove, 'halfmove clock'], [fullmove, 'move number']]) {
      if (counter !== undefined && !/^\d+$/.test(counter)) {
        return `The ${name} must be a whole number.`;
      }
    }
    if (fullmove !== undefined && Number(fullmove) < 1) return 'The move number starts at 1.';

    const game = new ChessGame(fen, { trackRepetition: false });
    const justMoved: PieceColor = active === 'w' ? 'black' : 'white';
    if (game.isKingInCheck(justMoved)) {
      return `${justMoved === 'white' ? 'White' : 'Black'} is in check but it is not their move, which cannot happen in a game.`;
    }
    return null;
  }

  private static parseFEN(fen: string): {
    board: Board;
    currentPlayer: PieceColor;
    castlingRights: CastlingRights;
    enPassantTarget: Position | null;
    halfmoveClock: number;
    fullmoveNumber: number;
  } {
    const parts = fen.trim().split(/\s+/);
    if (parts.length < 4) throw new Error(`Invalid FEN: "${fen}"`);
    const [placement, active, castling, enPassant, halfmove, fullmove] = parts;

    const board = createEmptyBoard();
    const rows = placement.split('/');
    if (rows.length !== 8) throw new Error(`Invalid FEN board: "${placement}"`);

    rows.forEach((rowText, row) => {
      let col = 0;
      for (const char of rowText) {
        if (char >= '1' && char <= '8') {
          col += Number(char);
          continue;
        }
        const type = FEN_TO_PIECE[char.toLowerCase()];
        if (!type) throw new Error(`Invalid FEN piece: "${char}"`);
        if (col > 7) throw new Error(`Invalid FEN row: "${rowText}"`);
        const color: PieceColor = char === char.toUpperCase() ? 'white' : 'black';
        const homeRow = color === 'white' ? 7 : 0;
        const pawnRow = color === 'white' ? 6 : 1;
        // `hasMoved` is cosmetic (castling uses explicit rights) but keeping it
        // consistent with the position avoids surprising UI hints.
        const hasMoved = type === 'pawn' ? row !== pawnRow : row !== homeRow;
        board[row][col] = { type, color, hasMoved };
        col += 1;
      }
    });

    return {
      board,
      currentPlayer: active === 'b' ? 'black' : 'white',
      castlingRights: {
        whiteKingside: castling.includes('K'),
        whiteQueenside: castling.includes('Q'),
        blackKingside: castling.includes('k'),
        blackQueenside: castling.includes('q'),
      },
      enPassantTarget: enPassant === '-' ? null : parseSquareName(enPassant),
      halfmoveClock: Number(halfmove ?? 0) || 0,
      fullmoveNumber: Number(fullmove ?? 1) || 1,
    };
  }

  public toFEN(): string {
    const placement = this.board
      .map((row) => {
        let text = '';
        let empty = 0;
        for (const piece of row) {
          if (!piece) {
            empty += 1;
            continue;
          }
          if (empty > 0) {
            text += empty;
            empty = 0;
          }
          const letter = PIECE_TO_FEN[piece.type];
          text += piece.color === 'white' ? letter.toUpperCase() : letter;
        }
        return empty > 0 ? text + empty : text;
      })
      .join('/');

    const rights =
      (this.castlingRights.whiteKingside ? 'K' : '') +
      (this.castlingRights.whiteQueenside ? 'Q' : '') +
      (this.castlingRights.blackKingside ? 'k' : '') +
      (this.castlingRights.blackQueenside ? 'q' : '');

    return [
      placement,
      this.currentPlayer === 'white' ? 'w' : 'b',
      rights || '-',
      this.enPassantTarget ? getSquareName(this.enPassantTarget) : '-',
      this.halfmoveClock,
      this.fullmoveNumber,
    ].join(' ');
  }

  // -------------------------------------------------------------- state ----

  /** A deep snapshot. Callers can hold on to it without seeing later mutations. */
  public getGameState(): GameState {
    const legalMoves = this.getLegalMoves(this.currentPlayer);
    const isCheck = this.isKingInCheck(this.currentPlayer);
    const hasMoves = legalMoves.length > 0;

    const isCheckmate = isCheck && !hasMoves;
    const isStalemate = !isCheck && !hasMoves;
    const insufficient = this.hasInsufficientMaterial();
    const fiftyMove = this.halfmoveClock >= 100;
    const threefold = this.isThreefoldRepetition();
    const isDraw = isStalemate || insufficient || fiftyMove || threefold;

    let result: GameResult | null = null;
    if (isCheckmate) result = 'checkmate';
    else if (isStalemate) result = 'stalemate';
    else if (insufficient) result = 'insufficient-material';
    else if (fiftyMove) result = 'fifty-move';
    else if (threefold) result = 'threefold-repetition';

    return {
      board: copyBoard(this.board),
      currentPlayer: this.currentPlayer,
      isCheck,
      isCheckmate,
      isStalemate,
      isDraw,
      gameOver: isCheckmate || isDraw,
      result,
      winner: isCheckmate ? getOppositeColor(this.currentPlayer) : null,
      moveHistory: this.moveHistory.map((move) => ({ ...move })),
      lastMove: this.moveHistory.length
        ? { ...this.moveHistory[this.moveHistory.length - 1] }
        : null,
      castlingRights: { ...this.castlingRights },
      enPassantTarget: this.enPassantTarget ? { ...this.enPassantTarget } : null,
      halfmoveClock: this.halfmoveClock,
      fullmoveNumber: this.fullmoveNumber,
      movesPerTurn: this.movesPerTurn,
      movesThisTurn: this.movesThisTurn,
      movesLeftInTurn: this.movesLeftInTurn,
    };
  }

  public getMovesPerTurn(): number {
    return this.movesPerTurn;
  }

  public getCurrentPlayer(): PieceColor {
    return this.currentPlayer;
  }

  public getPieceAt(pos: Position): Piece | null {
    if (!isValidPosition(pos)) return null;
    const piece = this.board[pos.row][pos.col];
    return piece ? { ...piece } : null;
  }

  public getMoveHistory(): Move[] {
    return this.moveHistory.map((move) => ({ ...move }));
  }

  public getHalfmoveClock(): number {
    return this.halfmoveClock;
  }

  /**
   * Uncopied access to a square, for the search hot path where cloning a piece
   * per lookup is measurable. Treat the result as read-only.
   */
  public readSquare(row: number, col: number): Piece | null {
    return this.board[row][col];
  }

  /**
   * The low half of the position's Zobrist hash. Together with `getHashHi` it
   * identifies the position (pieces, side to move, castling rights and en
   * passant file) for the search's transposition table.
   */
  public getHashLo(): number {
    return this.hashLo;
  }

  public getHashHi(): number {
    return this.hashHi;
  }

  /**
   * The hashes of the positions played since the last capture or pawn move,
   * oldest first, not counting the current one. Nothing older can ever recur,
   * so this is everything a search needs to see a repetition coming.
   *
   * Taken from the undo stack, which records the hash of each position a move
   * was played from. A game set up from a FEN knows nothing of the moves that
   * led to it, and neither does a clone, so both start with an empty history.
   */
  public getRepetitionHistory(): PositionHashes {
    const records = this.undoStack.slice(
      Math.max(0, this.undoStack.length - this.halfmoveClock),
    );
    return {
      lo: records.map((record) => record.hashLo),
      hi: records.map((record) => record.hashHi),
    };
  }

  public clone(options: { trackRepetition?: boolean } = {}): ChessGame {
    const copy = new ChessGame(this.toFEN(), {
      trackRepetition: options.trackRepetition ?? false,
      movesPerTurn: this.movesPerTurn,
    });
    copy.movesLeftInTurn = this.movesLeftInTurn;
    copy.movesThisTurn = this.movesThisTurn;
    copy.moveHistory = this.moveHistory.map((move) => ({ ...move }));
    if (copy.trackRepetition) {
      copy.positionCounts = new Map(this.positionCounts);
    }
    return copy;
  }

  /**
   * Starts again from `fen`. `movesPerTurn` changes the kind of game; left
   * out, the game keeps the number it had.
   */
  public reset(fen: string = STARTING_FEN, movesPerTurn: number = this.movesPerTurn): void {
    const parsed = ChessGame.parseFEN(fen);
    this.movesPerTurn = normaliseMovesPerTurn(movesPerTurn);
    this.movesLeftInTurn = 1;
    this.movesThisTurn = 1;
    this.board = parsed.board;
    this.currentPlayer = parsed.currentPlayer;
    this.castlingRights = parsed.castlingRights;
    this.enPassantTarget = parsed.enPassantTarget;
    this.halfmoveClock = parsed.halfmoveClock;
    this.fullmoveNumber = parsed.fullmoveNumber;
    this.moveHistory = [];
    this.undoStack = [];
    this.nullStack = [];
    this.positionCounts = new Map();
    this.invalidateCache();
    this.refreshKingPositions();
    this.refreshHash();
    if (this.trackRepetition) {
      this.positionCounts.set(this.getPositionKey(), 1);
    }
  }

  private invalidateCache(): void {
    this.legalMoveCache = null;
    this.legalMoveCacheColor = null;
  }

  private refreshKingPositions(): void {
    this.kingPositions = { white: null, black: null };
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const piece = this.board[row][col];
        if (piece?.type === 'king') this.kingPositions[piece.color] = { row, col };
      }
    }
  }

  /** Hashes the position from scratch. Moves keep it current incrementally. */
  private refreshHash(): void {
    let lo = 0;
    let hi = 0;
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const piece = this.board[row][col];
        if (!piece) continue;
        const index = pieceKeyIndex(piece, row, col);
        lo ^= ZOBRIST.pieces.lo[index];
        hi ^= ZOBRIST.pieces.hi[index];
      }
    }
    const rights = castlingIndex(this.castlingRights);
    lo ^= ZOBRIST.castling.lo[rights];
    hi ^= ZOBRIST.castling.hi[rights];
    if (this.enPassantTarget) {
      lo ^= ZOBRIST.enPassantFile.lo[this.enPassantTarget.col];
      hi ^= ZOBRIST.enPassantFile.hi[this.enPassantTarget.col];
    }
    if (this.currentPlayer === 'black') {
      lo ^= ZOBRIST.side.lo[0];
      hi ^= ZOBRIST.side.hi[0];
    }
    this.hashLo = lo;
    this.hashHi = hi;
  }

  /** Hashes the position from scratch, for tests that check the incremental hash. */
  public computeHashFromScratch(): { lo: number; hi: number } {
    const saved = { lo: this.hashLo, hi: this.hashHi };
    this.refreshHash();
    const fresh = { lo: this.hashLo, hi: this.hashHi };
    this.hashLo = saved.lo;
    this.hashHi = saved.hi;
    return fresh;
  }

  private togglePiece(piece: Piece, row: number, col: number): void {
    const index = pieceKeyIndex(piece, row, col);
    this.hashLo ^= ZOBRIST.pieces.lo[index];
    this.hashHi ^= ZOBRIST.pieces.hi[index];
  }

  // ------------------------------------------------------- attack tests ----

  /**
   * Ray-casts outwards from `pos` instead of generating every enemy move, which
   * turns the hot path of legality checking from O(pieces x moves) into a fixed
   * handful of lookups.
   */
  public isSquareAttacked(pos: Position, byColor: PieceColor): boolean {
    const { row, col } = pos;
    const board = this.board;

    // Pawns. White pawns move towards row 0, so they attack from row + 1.
    const pawnRow = byColor === 'white' ? row + 1 : row - 1;
    if (pawnRow >= 0 && pawnRow < 8) {
      const pawns = board[pawnRow];
      if (col > 0) {
        const piece = pawns[col - 1];
        if (piece && piece.color === byColor && piece.type === 'pawn') return true;
      }
      if (col < 7) {
        const piece = pawns[col + 1];
        if (piece && piece.color === byColor && piece.type === 'pawn') return true;
      }
    }

    for (let i = 0; i < 8; i++) {
      const r = row + KNIGHT_DR[i];
      const c = col + KNIGHT_DC[i];
      if (r < 0 || r > 7 || c < 0 || c > 7) continue;
      const piece = board[r][c];
      if (piece && piece.color === byColor && piece.type === 'knight') return true;
    }

    for (let i = 0; i < 8; i++) {
      const r = row + KING_DR[i];
      const c = col + KING_DC[i];
      if (r < 0 || r > 7 || c < 0 || c > 7) continue;
      const piece = board[r][c];
      if (piece && piece.color === byColor && piece.type === 'king') return true;
    }

    for (let d = 0; d < 4; d++) {
      const dr = ROOK_DR[d];
      const dc = ROOK_DC[d];
      let r = row + dr;
      let c = col + dc;
      while (r >= 0 && r <= 7 && c >= 0 && c <= 7) {
        const piece = board[r][c];
        if (piece) {
          if (piece.color === byColor && (piece.type === 'rook' || piece.type === 'queen')) {
            return true;
          }
          break;
        }
        r += dr;
        c += dc;
      }
    }

    for (let d = 0; d < 4; d++) {
      const dr = BISHOP_DR[d];
      const dc = BISHOP_DC[d];
      let r = row + dr;
      let c = col + dc;
      while (r >= 0 && r <= 7 && c >= 0 && c <= 7) {
        const piece = board[r][c];
        if (piece) {
          if (piece.color === byColor && (piece.type === 'bishop' || piece.type === 'queen')) {
            return true;
          }
          break;
        }
        r += dr;
        c += dc;
      }
    }

    return false;
  }

  public isKingInCheck(color: PieceColor): boolean {
    const kingPos = this.kingPositions[color];
    // A position with no king only arises in tests and contrived FENs.
    if (!kingPos) return false;
    return this.isSquareAttacked(kingPos, getOppositeColor(color));
  }

  // --------------------------------------------------- move generation ----

  public getLegalMoves(color: PieceColor = this.currentPlayer): Move[] {
    if (this.legalMoveCache && this.legalMoveCacheColor === color) {
      return this.legalMoveCache;
    }

    const inCheck = this.isKingInCheck(color);
    const legal: Move[] = [];
    for (const move of this.generatePseudoLegalMoves(color)) {
      if (!this.leavesOwnKingInCheck(move, inCheck)) legal.push(move);
    }

    this.legalMoveCache = legal;
    this.legalMoveCacheColor = color;
    return legal;
  }

  /**
   * True if `color` has at least one legal move. Generates one piece's moves at
   * a time and stops at the first legal one, which nearly always comes from
   * the first piece tried - far cheaper than building the whole list.
   */
  public hasLegalMove(
    color: PieceColor = this.currentPlayer,
    kingInCheck?: boolean,
  ): boolean {
    if (this.legalMoveCache && this.legalMoveCacheColor === color) {
      return this.legalMoveCache.length > 0;
    }
    const inCheck = kingInCheck ?? this.isKingInCheck(color);
    const moves: Move[] = [];
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const piece = this.board[row][col];
        if (!piece || piece.color !== color) continue;
        moves.length = 0;
        this.addPieceMoves({ row, col }, piece, moves);
        for (const move of moves) {
          if (!this.leavesOwnKingInCheck(move, inCheck)) return true;
        }
      }
    }
    return false;
  }

  /**
   * Whether a pseudo-legal move would leave the mover's own king attacked, which
   * is the only thing that separates pseudo-legal from legal.
   *
   * This is the legality test behind every move list, so it is kept as cheap as
   * possible: it shifts only the pieces involved, asks whether the king is
   * attacked, and puts them straight back. It never touches castling rights,
   * the clocks, the hash or the undo stack the way a full `applyMove` would,
   * and it leaves the legal move cache alone because the position it restores
   * is identical.
   *
   * A promotion leaves the pawn standing in for the new piece: either one
   * blocks a line to its own king equally well, and neither can attack it.
   *
   * Pass `kingInCheck` when it is already known (it is the same for every move
   * in a position) to unlock the fast path: when the king is not in check, a
   * move by any other piece can only expose it by vacating a square on a line
   * through the king - a pin - so a piece starting off every such line moves
   * legally without any attack test. En passant is the exception, since it also
   * empties the captured pawn's square, and always takes the full test.
   */
  public leavesOwnKingInCheck(move: Move, kingInCheck?: boolean): boolean {
    const board = this.board;
    const { from, to } = move;
    const piece = board[from.row][from.col];
    if (!piece) return true;
    const color = piece.color;

    if (kingInCheck === false && piece.type !== 'king' && !move.enPassant) {
      const king = this.kingPositions[color];
      if (!king) return false;
      const dr = from.row - king.row;
      const dc = from.col - king.col;
      if (dr !== 0 && dc !== 0 && dr !== dc && dr !== -dc) return false;
    }

    const displaced = board[to.row][to.col];
    // En passant is the one capture whose victim is not on the target square.
    let epRow = -1;
    let epCol = -1;
    let epPawn: Piece | null = null;
    if (move.enPassant && move.capturedAt) {
      epRow = move.capturedAt.row;
      epCol = move.capturedAt.col;
      epPawn = board[epRow][epCol];
      board[epRow][epCol] = null;
    }

    let rookFromCol = -1;
    let rookToCol = -1;
    let rook: Piece | null = null;
    if (move.castling) {
      rookFromCol = move.castling === 'kingside' ? 7 : 0;
      rookToCol = move.castling === 'kingside' ? 5 : 3;
      rook = board[from.row][rookFromCol];
      board[from.row][rookFromCol] = null;
      board[from.row][rookToCol] = rook;
    }

    board[from.row][from.col] = null;
    board[to.row][to.col] = piece;

    const kingPos = piece.type === 'king' ? to : this.kingPositions[color];
    const inCheck = kingPos ? this.isSquareAttacked(kingPos, getOppositeColor(color)) : false;

    board[to.row][to.col] = displaced;
    board[from.row][from.col] = piece;
    if (move.castling) {
      board[from.row][rookToCol] = null;
      board[from.row][rookFromCol] = rook;
    }
    if (epPawn) board[epRow][epCol] = epPawn;

    return inCheck;
  }

  /** Legal moves for the piece standing on `from`. */
  public getLegalMovesFrom(from: Position): Move[] {
    if (!isValidPosition(from)) return [];
    const piece = this.board[from.row][from.col];
    if (!piece) return [];
    return this.getLegalMoves(piece.color).filter((move) =>
      isSamePosition(move.from, from),
    );
  }

  /** Destination squares only - convenient for highlighting the board. */
  public getLegalDestinations(from: Position): Position[] {
    const seen = new Set<string>();
    const destinations: Position[] = [];
    for (const move of this.getLegalMovesFrom(from)) {
      const key = `${move.to.row},${move.to.col}`;
      if (seen.has(key)) continue;
      seen.add(key);
      destinations.push(move.to);
    }
    return destinations;
  }

  public generatePseudoLegalMoves(color: PieceColor): Move[] {
    const moves: Move[] = [];
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const piece = this.board[row][col];
        if (!piece || piece.color !== color) continue;
        this.addPieceMoves({ row, col }, piece, moves);
      }
    }
    return moves;
  }

  private addPieceMoves(from: Position, piece: Piece, moves: Move[]): void {
    switch (piece.type) {
      case 'pawn':
        this.addPawnMoves(from, piece, moves);
        break;
      case 'knight':
        this.addStepMoves(from, piece, KNIGHT_OFFSETS, moves);
        break;
      case 'king':
        this.addStepMoves(from, piece, KING_OFFSETS, moves);
        this.addCastlingMoves(from, piece, moves);
        break;
      case 'rook':
        this.addSlidingMoves(from, piece, ROOK_DIRECTIONS, moves);
        break;
      case 'bishop':
        this.addSlidingMoves(from, piece, BISHOP_DIRECTIONS, moves);
        break;
      case 'queen':
        this.addSlidingMoves(from, piece, ROOK_DIRECTIONS, moves);
        this.addSlidingMoves(from, piece, BISHOP_DIRECTIONS, moves);
        break;
    }
  }

  /**
   * Only the pseudo-legal captures and promotions: exactly the moves
   * `generatePseudoLegalMoves` returns that capture or promote, in the same
   * order, without building the quiet moves only to throw them away. This is
   * what the quiescence search runs on, and it runs at most nodes of the tree.
   */
  public generatePseudoLegalCaptures(color: PieceColor): Move[] {
    const moves: Move[] = [];
    const board = this.board;
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const piece = board[row][col];
        if (!piece || piece.color !== color) continue;
        const from = { row, col };
        switch (piece.type) {
          case 'pawn':
            this.addPawnCaptures(from, piece, moves);
            break;
          case 'knight':
            this.addStepCaptures(from, piece, KNIGHT_DR, KNIGHT_DC, moves);
            break;
          case 'king':
            this.addStepCaptures(from, piece, KING_DR, KING_DC, moves);
            break;
          case 'rook':
            this.addSlidingCaptures(from, piece, ROOK_DR, ROOK_DC, moves);
            break;
          case 'bishop':
            this.addSlidingCaptures(from, piece, BISHOP_DR, BISHOP_DC, moves);
            break;
          case 'queen':
            this.addSlidingCaptures(from, piece, ROOK_DR, ROOK_DC, moves);
            this.addSlidingCaptures(from, piece, BISHOP_DR, BISHOP_DC, moves);
            break;
        }
      }
    }
    return moves;
  }

  /** `addPawnMoves` restricted to promotions, captures and en passant. */
  private addPawnCaptures(from: Position, piece: Piece, moves: Move[]): void {
    const direction = piece.color === 'white' ? -1 : 1;
    const promotionRow = piece.color === 'white' ? 0 : 7;

    const pushRow = from.row + direction;
    if (pushRow < 0 || pushRow > 7) return;

    // A push only counts here when it promotes; a double push never does.
    if (pushRow === promotionRow && !this.board[pushRow][from.col]) {
      this.addPawnMove(from, { row: pushRow, col: from.col }, piece, null, promotionRow, moves);
    }

    for (let side = 0; side < 2; side++) {
      const col = from.col + (side === 0 ? -1 : 1);
      if (col < 0 || col > 7) continue;
      const target = this.board[pushRow][col];

      if (target) {
        if (target.color !== piece.color) {
          this.addPawnMove(from, { row: pushRow, col }, piece, target, promotionRow, moves);
        }
        continue;
      }

      if (
        this.enPassantTarget &&
        this.enPassantTarget.row === pushRow &&
        this.enPassantTarget.col === col
      ) {
        const capturedAt = { row: from.row, col };
        const capturedPawn = this.board[capturedAt.row][capturedAt.col];
        if (capturedPawn?.type === 'pawn' && capturedPawn.color !== piece.color) {
          moves.push({
            from,
            to: { row: pushRow, col },
            piece,
            capturedPiece: capturedPawn,
            capturedAt,
            enPassant: true,
          });
        }
      }
    }
  }

  private addStepCaptures(
    from: Position,
    piece: Piece,
    dRows: readonly number[],
    dCols: readonly number[],
    moves: Move[],
  ): void {
    for (let i = 0; i < dRows.length; i++) {
      const row = from.row + dRows[i];
      const col = from.col + dCols[i];
      if (row < 0 || row > 7 || col < 0 || col > 7) continue;
      const target = this.board[row][col];
      if (!target || target.color === piece.color) continue;
      const to = { row, col };
      moves.push({ from, to, piece, capturedPiece: target, capturedAt: to });
    }
  }

  private addSlidingCaptures(
    from: Position,
    piece: Piece,
    dRows: readonly number[],
    dCols: readonly number[],
    moves: Move[],
  ): void {
    for (let d = 0; d < dRows.length; d++) {
      const dr = dRows[d];
      const dc = dCols[d];
      let row = from.row + dr;
      let col = from.col + dc;
      while (row >= 0 && row <= 7 && col >= 0 && col <= 7) {
        const target = this.board[row][col];
        if (target) {
          if (target.color !== piece.color) {
            const to = { row, col };
            moves.push({ from, to, piece, capturedPiece: target, capturedAt: to });
          }
          break;
        }
        row += dr;
        col += dc;
      }
    }
  }

  private addPawnMoves(from: Position, piece: Piece, moves: Move[]): void {
    const direction = piece.color === 'white' ? -1 : 1;
    const startRow = piece.color === 'white' ? 6 : 1;
    const promotionRow = piece.color === 'white' ? 0 : 7;

    const pushRow = from.row + direction;
    if (pushRow < 0 || pushRow > 7) return;

    if (!this.board[pushRow][from.col]) {
      this.addPawnMove(from, { row: pushRow, col: from.col }, piece, null, promotionRow, moves);

      if (from.row === startRow) {
        const doubleRow = from.row + 2 * direction;
        if (!this.board[doubleRow][from.col]) {
          moves.push({ from, to: { row: doubleRow, col: from.col }, piece });
        }
      }
    }

    for (let side = 0; side < 2; side++) {
      const col = from.col + (side === 0 ? -1 : 1);
      if (col < 0 || col > 7) continue;
      const target = this.board[pushRow][col];

      if (target) {
        if (target.color !== piece.color) {
          this.addPawnMove(from, { row: pushRow, col }, piece, target, promotionRow, moves);
        }
        continue;
      }

      if (
        this.enPassantTarget &&
        this.enPassantTarget.row === pushRow &&
        this.enPassantTarget.col === col
      ) {
        const capturedAt = { row: from.row, col };
        const capturedPawn = this.board[capturedAt.row][capturedAt.col];
        // Guard against a malformed FEN advertising an impossible ep square.
        if (capturedPawn?.type === 'pawn' && capturedPawn.color !== piece.color) {
          moves.push({
            from,
            to: { row: pushRow, col },
            piece,
            capturedPiece: capturedPawn,
            capturedAt,
            enPassant: true,
          });
        }
      }
    }
  }

  /** Expands a pawn move into four promotion moves when it reaches the last rank. */
  private addPawnMove(
    from: Position,
    to: Position,
    piece: Piece,
    captured: Piece | null,
    promotionRow: number,
    moves: Move[],
  ): void {
    if (to.row === promotionRow) {
      for (const promotion of PROMOTION_PIECES) {
        moves.push({
          from,
          to,
          piece,
          capturedPiece: captured ?? undefined,
          capturedAt: captured ? to : undefined,
          promotion,
        });
      }
      return;
    }
    moves.push({
      from,
      to,
      piece,
      capturedPiece: captured ?? undefined,
      capturedAt: captured ? to : undefined,
    });
  }

  private addStepMoves(
    from: Position,
    piece: Piece,
    offsets: Offsets,
    moves: Move[],
  ): void {
    for (let i = 0; i < offsets.length; i++) {
      const row = from.row + offsets[i][0];
      const col = from.col + offsets[i][1];
      if (row < 0 || row > 7 || col < 0 || col > 7) continue;
      const target = this.board[row][col];
      if (target && target.color === piece.color) continue;
      const to = { row, col };
      moves.push({
        from,
        to,
        piece,
        capturedPiece: target ?? undefined,
        capturedAt: target ? to : undefined,
      });
    }
  }

  private addSlidingMoves(
    from: Position,
    piece: Piece,
    directions: Offsets,
    moves: Move[],
  ): void {
    for (let d = 0; d < directions.length; d++) {
      const dr = directions[d][0];
      const dc = directions[d][1];
      let row = from.row + dr;
      let col = from.col + dc;
      while (row >= 0 && row <= 7 && col >= 0 && col <= 7) {
        const target = this.board[row][col];
        const to = { row, col };
        if (!target) {
          moves.push({ from, to, piece });
          row += dr;
          col += dc;
          continue;
        }
        if (target.color !== piece.color) {
          moves.push({ from, to, piece, capturedPiece: target, capturedAt: to });
        }
        break;
      }
    }
  }

  /**
   * Castling requires: the right is still held, the king and rook are actually
   * on their home squares, every square between them is empty, and the king is
   * not in check nor passes through (or lands on) an attacked square.
   */
  private addCastlingMoves(from: Position, piece: Piece, moves: Move[]): void {
    const homeRow = piece.color === 'white' ? 7 : 0;
    if (from.row !== homeRow || from.col !== 4) return;

    const kingside =
      piece.color === 'white'
        ? this.castlingRights.whiteKingside
        : this.castlingRights.blackKingside;
    const queenside =
      piece.color === 'white'
        ? this.castlingRights.whiteQueenside
        : this.castlingRights.blackQueenside;
    if (!kingside && !queenside) return;

    const enemy = getOppositeColor(piece.color);
    // Cheapest disqualifier first: castling out of check is never legal.
    if (this.isSquareAttacked(from, enemy)) return;

    const rookAt = (col: number): boolean => {
      const rook = this.board[homeRow][col];
      return rook?.type === 'rook' && rook.color === piece.color;
    };

    if (
      kingside &&
      rookAt(7) &&
      !this.board[homeRow][5] &&
      !this.board[homeRow][6] &&
      !this.isSquareAttacked({ row: homeRow, col: 5 }, enemy) &&
      !this.isSquareAttacked({ row: homeRow, col: 6 }, enemy)
    ) {
      moves.push({ from, to: { row: homeRow, col: 6 }, piece, castling: 'kingside' });
    }

    if (
      queenside &&
      rookAt(0) &&
      !this.board[homeRow][1] &&
      !this.board[homeRow][2] &&
      !this.board[homeRow][3] &&
      // b1/b8 may be attacked - only the king's own path matters.
      !this.isSquareAttacked({ row: homeRow, col: 3 }, enemy) &&
      !this.isSquareAttacked({ row: homeRow, col: 2 }, enemy)
    ) {
      moves.push({ from, to: { row: homeRow, col: 2 }, piece, castling: 'queenside' });
    }
  }

  // ------------------------------------------------------- making moves ----

  /**
   * Plays a move after checking it against the legal move list. Returns the move
   * that was played (with SAN attached) or `null` if it was not legal.
   */
  public makeMove(
    from: Position,
    to: Position,
    promotion?: PromotionPiece,
  ): Move | null {
    if (this.isGameOver()) return null;

    const legalBefore = this.getLegalMoves(this.currentPlayer);
    const candidates = legalBefore.filter(
      (move) => isSamePosition(move.from, from) && isSamePosition(move.to, to),
    );
    if (candidates.length === 0) return null;

    const move =
      candidates.find((candidate) => candidate.promotion === promotion) ??
      // Default an unspecified promotion to a queen rather than rejecting it.
      candidates.find((candidate) => candidate.promotion === 'queen') ??
      candidates[0];

    this.applyMove(move);

    const opponentInCheck = this.isKingInCheck(this.currentPlayer);
    const opponentHasMoves = this.getLegalMoves(this.currentPlayer).length > 0;
    const played: Move = {
      ...move,
      san: this.toSAN(move, legalBefore, opponentInCheck, opponentInCheck && !opponentHasMoves),
    };

    if (this.movesLeftInTurn > 1 && !opponentInCheck && this.continueTurn()) {
      this.movesLeftInTurn -= 1;
    } else {
      this.movesLeftInTurn = this.movesPerTurn;
      this.movesThisTurn = this.movesPerTurn;
    }

    if (this.trackRepetition) {
      this.undoStack[this.undoStack.length - 1].positionKey = this.recordPosition();
    }
    this.moveHistory.push(played);
    return played;
  }

  /**
   * In a multi-move game, hands the move back to the side that has just
   * moved, so it can make its next move of the turn. Returns `false`, and
   * changes nothing, if that side would have no legal move, in which case
   * the turn simply ends early.
   *
   * The rules follow Marseillais chess, the best-known game of this kind:
   * a move that gives check ends the turn at once (so a side is never asked
   * to move while its opponent is in check), and an en passant chance only
   * survives when the double step was the last move of a turn. The game's
   * very first turn is a single move, which keeps White's head start no
   * bigger than in ordinary chess.
   */
  private continueTurn(): boolean {
    const saved = {
      enPassantTarget: this.enPassantTarget,
      fullmoveNumber: this.fullmoveNumber,
      hashLo: this.hashLo,
      hashHi: this.hashHi,
    };
    const mover = getOppositeColor(this.currentPlayer);

    if (this.enPassantTarget) {
      this.hashLo ^= ZOBRIST.enPassantFile.lo[this.enPassantTarget.col];
      this.hashHi ^= ZOBRIST.enPassantFile.hi[this.enPassantTarget.col];
      this.enPassantTarget = null;
    }
    // The move number goes up once a full round of turns is done, not with
    // each of Black's moves inside one.
    if (mover === 'black') this.fullmoveNumber -= 1;
    this.currentPlayer = mover;
    this.hashLo ^= ZOBRIST.side.lo[0];
    this.hashHi ^= ZOBRIST.side.hi[0];
    this.invalidateCache();

    if (this.getLegalMoves(mover).length > 0) return true;

    this.enPassantTarget = saved.enPassantTarget;
    this.fullmoveNumber = saved.fullmoveNumber;
    this.hashLo = saved.hashLo;
    this.hashHi = saved.hashHi;
    this.currentPlayer = getOppositeColor(mover);
    this.invalidateCache();
    return false;
  }

  /** True when the move needs the player to pick a promotion piece. */
  public requiresPromotion(from: Position, to: Position): boolean {
    return this.getLegalMovesFrom(from).some(
      (move) => isSamePosition(move.to, to) && Boolean(move.promotion),
    );
  }

  /** Takes back the last played move, including bookkeeping and history. */
  public undoLastMove(): Move | null {
    if (this.undoStack.length === 0) return null;
    const record = this.undoStack[this.undoStack.length - 1];
    if (this.trackRepetition && record.positionKey) {
      const count = this.positionCounts.get(record.positionKey) ?? 0;
      if (count <= 1) this.positionCounts.delete(record.positionKey);
      else this.positionCounts.set(record.positionKey, count - 1);
    }
    this.revertMove();
    return this.moveHistory.pop() ?? null;
  }

  /** Applies a move to the board without validating it. Used by the search. */
  public applyMove(move: Move): void {
    const piece = this.board[move.from.row][move.from.col];
    if (!piece) throw new Error(`No piece on ${getSquareName(move.from)}`);

    const capturedAt = move.capturedAt ?? (move.capturedPiece ? move.to : null);
    const captured = capturedAt ? this.board[capturedAt.row][capturedAt.col] : null;

    const record: UndoRecord = {
      move,
      movedPiece: piece,
      movedPieceHadMoved: piece.hasMoved,
      captured,
      capturedAt,
      rook: null,
      rookFrom: null,
      rookTo: null,
      rookHadMoved: false,
      castlingRights: this.castlingRights,
      enPassantTarget: this.enPassantTarget,
      halfmoveClock: this.halfmoveClock,
      fullmoveNumber: this.fullmoveNumber,
      positionKey: null,
      hashLo: this.hashLo,
      hashHi: this.hashHi,
      movesLeftInTurn: this.movesLeftInTurn,
      movesThisTurn: this.movesThisTurn,
    };

    if (capturedAt) {
      if (captured) this.togglePiece(captured, capturedAt.row, capturedAt.col);
      this.board[capturedAt.row][capturedAt.col] = null;
    }
    this.togglePiece(piece, move.from.row, move.from.col);
    this.board[move.from.row][move.from.col] = null;
    const landed: Piece = move.promotion
      ? { type: move.promotion, color: piece.color, hasMoved: true }
      : piece;
    this.board[move.to.row][move.to.col] = landed;
    this.togglePiece(landed, move.to.row, move.to.col);
    piece.hasMoved = true;

    if (move.castling) {
      const homeRow = move.from.row;
      const rookFrom = { row: homeRow, col: move.castling === 'kingside' ? 7 : 0 };
      const rookTo = { row: homeRow, col: move.castling === 'kingside' ? 5 : 3 };
      const rook = this.board[rookFrom.row][rookFrom.col];
      if (rook) {
        record.rook = rook;
        record.rookFrom = rookFrom;
        record.rookTo = rookTo;
        record.rookHadMoved = rook.hasMoved;
        this.board[rookFrom.row][rookFrom.col] = null;
        this.board[rookTo.row][rookTo.col] = rook;
        this.togglePiece(rook, rookFrom.row, rookFrom.col);
        this.togglePiece(rook, rookTo.row, rookTo.col);
        rook.hasMoved = true;
      }
    }

    if (piece.type === 'king') this.kingPositions[piece.color] = move.to;

    const rightsBefore = castlingIndex(this.castlingRights);
    this.updateCastlingRights(move, piece, captured, capturedAt);
    const rightsAfter = castlingIndex(this.castlingRights);
    if (rightsAfter !== rightsBefore) {
      this.hashLo ^= ZOBRIST.castling.lo[rightsBefore] ^ ZOBRIST.castling.lo[rightsAfter];
      this.hashHi ^= ZOBRIST.castling.hi[rightsBefore] ^ ZOBRIST.castling.hi[rightsAfter];
    }

    if (this.enPassantTarget) {
      this.hashLo ^= ZOBRIST.enPassantFile.lo[this.enPassantTarget.col];
      this.hashHi ^= ZOBRIST.enPassantFile.hi[this.enPassantTarget.col];
    }
    this.enPassantTarget =
      piece.type === 'pawn' && Math.abs(move.to.row - move.from.row) === 2
        ? { row: (move.from.row + move.to.row) / 2, col: move.from.col }
        : null;
    if (this.enPassantTarget) {
      this.hashLo ^= ZOBRIST.enPassantFile.lo[this.enPassantTarget.col];
      this.hashHi ^= ZOBRIST.enPassantFile.hi[this.enPassantTarget.col];
    }

    this.halfmoveClock = piece.type === 'pawn' || captured ? 0 : this.halfmoveClock + 1;
    if (this.currentPlayer === 'black') this.fullmoveNumber += 1;
    this.currentPlayer = getOppositeColor(this.currentPlayer);
    this.hashLo ^= ZOBRIST.side.lo[0];
    this.hashHi ^= ZOBRIST.side.hi[0];

    this.undoStack.push(record);
    this.invalidateCache();
  }

  /** Reverses the most recent `applyMove`. Does not touch `moveHistory`. */
  public revertMove(): void {
    const record = this.undoStack.pop();
    if (!record) return;
    const { move } = record;

    this.board[move.from.row][move.from.col] = record.movedPiece;
    record.movedPiece.hasMoved = record.movedPieceHadMoved;
    this.board[move.to.row][move.to.col] = null;

    if (record.capturedAt && record.captured) {
      this.board[record.capturedAt.row][record.capturedAt.col] = record.captured;
    }

    if (record.rook && record.rookFrom && record.rookTo) {
      this.board[record.rookTo.row][record.rookTo.col] = null;
      this.board[record.rookFrom.row][record.rookFrom.col] = record.rook;
      record.rook.hasMoved = record.rookHadMoved;
    }

    if (record.movedPiece.type === 'king') {
      this.kingPositions[record.movedPiece.color] = move.from;
    }

    this.castlingRights = record.castlingRights;
    this.enPassantTarget = record.enPassantTarget;
    this.halfmoveClock = record.halfmoveClock;
    this.fullmoveNumber = record.fullmoveNumber;
    this.currentPlayer = record.movedPiece.color;
    this.hashLo = record.hashLo;
    this.hashHi = record.hashHi;
    this.movesLeftInTurn = record.movesLeftInTurn;
    this.movesThisTurn = record.movesThisTurn;
    this.invalidateCache();
  }

  /**
   * Passes the turn without moving: the search's null move. Asking "what if I
   * could move twice?" and still failing to beat the opponent's best shows a
   * position is so bad for them that it need not be searched in full.
   *
   * Never legal in a game, and only for the search: it must not be played
   * while in check, and must be undone with `revertNullMove` before any other
   * move is undone. An en passant chance lapses with the turn, and the
   * halfmove clock starts again, which keeps the search from counting a
   * position on either side of a null move as a repetition.
   */
  public applyNullMove(): void {
    this.nullStack.push({
      enPassantTarget: this.enPassantTarget,
      halfmoveClock: this.halfmoveClock,
      hashLo: this.hashLo,
      hashHi: this.hashHi,
    });
    if (this.enPassantTarget) {
      this.hashLo ^= ZOBRIST.enPassantFile.lo[this.enPassantTarget.col];
      this.hashHi ^= ZOBRIST.enPassantFile.hi[this.enPassantTarget.col];
      this.enPassantTarget = null;
    }
    this.halfmoveClock = 0;
    this.currentPlayer = getOppositeColor(this.currentPlayer);
    this.hashLo ^= ZOBRIST.side.lo[0];
    this.hashHi ^= ZOBRIST.side.hi[0];
    this.invalidateCache();
  }

  /** Takes back the most recent `applyNullMove`. */
  public revertNullMove(): void {
    const record = this.nullStack.pop();
    if (!record) return;
    this.enPassantTarget = record.enPassantTarget;
    this.halfmoveClock = record.halfmoveClock;
    this.hashLo = record.hashLo;
    this.hashHi = record.hashHi;
    this.currentPlayer = getOppositeColor(this.currentPlayer);
    this.invalidateCache();
  }

  /**
   * A king move forfeits both rights; a rook leaving - or being captured on -
   * a corner forfeits that side. The capture case is the one that is easy to
   * miss: taking a rook on h8 must strip Black's kingside right.
   */
  private updateCastlingRights(
    move: Move,
    piece: Piece,
    captured: Piece | null,
    capturedAt: Position | null,
  ): void {
    const current = this.castlingRights;
    // Once both sides have castled or lost their rights - most of any game -
    // there is nothing left to revoke, so skip the copy entirely.
    if (
      !current.whiteKingside &&
      !current.whiteQueenside &&
      !current.blackKingside &&
      !current.blackQueenside
    ) {
      return;
    }

    const rights = { ...current };

    if (piece.type === 'king') {
      if (piece.color === 'white') {
        rights.whiteKingside = false;
        rights.whiteQueenside = false;
      } else {
        rights.blackKingside = false;
        rights.blackQueenside = false;
      }
    }

    const revokeCorner = (pos: Position) => {
      if (pos.row === 7 && pos.col === 0) rights.whiteQueenside = false;
      if (pos.row === 7 && pos.col === 7) rights.whiteKingside = false;
      if (pos.row === 0 && pos.col === 0) rights.blackQueenside = false;
      if (pos.row === 0 && pos.col === 7) rights.blackKingside = false;
    };

    if (piece.type === 'rook') revokeCorner(move.from);
    if (captured?.type === 'rook' && capturedAt) revokeCorner(capturedAt);

    // The rights are only ever replaced, never edited in place (the undo
    // record holds on to the old object), so an unchanged set can be shared.
    if (
      rights.whiteKingside !== current.whiteKingside ||
      rights.whiteQueenside !== current.whiteQueenside ||
      rights.blackKingside !== current.blackKingside ||
      rights.blackQueenside !== current.blackQueenside
    ) {
      this.castlingRights = rights;
    }
  }

  // ------------------------------------------------------------ endings ----

  public isGameOver(): boolean {
    if (this.getLegalMoves(this.currentPlayer).length === 0) return true;
    return (
      this.hasInsufficientMaterial() ||
      this.halfmoveClock >= 100 ||
      this.isThreefoldRepetition()
    );
  }

  /**
   * The FIDE "dead position" cases detectable from material alone: K v K,
   * K+B v K, K+N v K and K+B v K+B with both bishops on one colour.
   * K+N+N v K is excluded - mate is not forced, but it is still reachable.
   */
  public hasInsufficientMaterial(): boolean {
    const minors: { color: PieceColor; type: PieceType; square: 'light' | 'dark' }[] = [];

    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const piece = this.board[row][col];
        if (!piece || piece.type === 'king') continue;
        if (piece.type === 'pawn' || piece.type === 'rook' || piece.type === 'queen') {
          return false;
        }
        minors.push({
          color: piece.color,
          type: piece.type,
          square: (row + col) % 2 === 0 ? 'light' : 'dark',
        });
      }
    }

    if (minors.length <= 1) return true;
    if (minors.length === 2) {
      const [a, b] = minors;
      if (a.type === 'bishop' && b.type === 'bishop' && a.color !== b.color) {
        return a.square === b.square;
      }
    }
    return false;
  }

  public isThreefoldRepetition(): boolean {
    if (!this.trackRepetition) return false;
    return (this.positionCounts.get(this.getPositionKey()) ?? 0) >= 3;
  }

  private recordPosition(): string {
    const key = this.getPositionKey();
    this.positionCounts.set(key, (this.positionCounts.get(key) ?? 0) + 1);
    return key;
  }

  /**
   * Positions repeat only if the side to move, castling rights and available
   * en passant capture all match too. The ep square is included only when a
   * capture is actually on offer, which is what FIDE compares.
   */
  private getPositionKey(): string {
    let placement = '';
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const piece = this.board[row][col];
        if (!piece) {
          placement += '.';
          continue;
        }
        const letter = PIECE_TO_FEN[piece.type];
        placement += piece.color === 'white' ? letter.toUpperCase() : letter;
      }
    }

    const rights =
      (this.castlingRights.whiteKingside ? 'K' : '') +
      (this.castlingRights.whiteQueenside ? 'Q' : '') +
      (this.castlingRights.blackKingside ? 'k' : '') +
      (this.castlingRights.blackQueenside ? 'q' : '');

    const ep = this.hasEnPassantCapture()
      ? getSquareName(this.enPassantTarget as Position)
      : '-';

    // Mid-turn in a multi-move game, how many moves the side has left is part
    // of the position too.
    const turn = this.movesPerTurn > 1 ? `|${this.movesLeftInTurn}` : '';
    return `${placement}|${this.currentPlayer}|${rights || '-'}|${ep}${turn}`;
  }

  private hasEnPassantCapture(): boolean {
    if (!this.enPassantTarget) return false;
    const { row, col } = this.enPassantTarget;
    const attackerRow = this.currentPlayer === 'white' ? row + 1 : row - 1;
    if (attackerRow < 0 || attackerRow > 7) return false;
    for (const dc of [-1, 1]) {
      const c = col + dc;
      if (c < 0 || c > 7) continue;
      const piece = this.board[attackerRow][c];
      if (piece?.type === 'pawn' && piece.color === this.currentPlayer) return true;
    }
    return false;
  }

  // ---------------------------------------------------------- notation ----

  /** Builds standard algebraic notation, including the minimum disambiguation. */
  private toSAN(
    move: Move,
    legalBefore: Move[],
    isCheck: boolean,
    isMate: boolean,
  ): string {
    const suffix = isMate ? '#' : isCheck ? '+' : '';
    if (move.castling) {
      return `${move.castling === 'kingside' ? 'O-O' : 'O-O-O'}${suffix}`;
    }

    const target = getSquareName(move.to);
    const isCapture = Boolean(move.capturedPiece);

    if (move.piece.type === 'pawn') {
      const body = isCapture ? `${FILES[move.from.col]}x${target}` : target;
      const promo = move.promotion ? `=${SAN_LETTER[move.promotion]}` : '';
      return `${body}${promo}${suffix}`;
    }

    const rivals = legalBefore.filter(
      (other) =>
        other.piece.type === move.piece.type &&
        other.piece.color === move.piece.color &&
        isSamePosition(other.to, move.to) &&
        !isSamePosition(other.from, move.from),
    );

    let disambiguation = '';
    if (rivals.length > 0) {
      const sameFile = rivals.some((other) => other.from.col === move.from.col);
      const sameRank = rivals.some((other) => other.from.row === move.from.row);
      if (!sameFile) disambiguation = FILES[move.from.col];
      else if (!sameRank) disambiguation = String(8 - move.from.row);
      else disambiguation = getSquareName(move.from);
    }

    return `${SAN_LETTER[move.piece.type]}${disambiguation}${
      isCapture ? 'x' : ''
    }${target}${suffix}`;
  }

  /**
   * Counts leaf nodes at `depth`. This is the standard correctness benchmark
   * for a move generator - the published node counts leave no room to be
   * subtly wrong about castling, en passant or promotion.
   */
  public perft(depth: number): number {
    if (depth === 0) return 1;
    const moves = this.getLegalMoves(this.currentPlayer);
    if (depth === 1) return moves.length;

    let nodes = 0;
    for (const move of moves) {
      this.applyMove(move);
      nodes += this.perft(depth - 1);
      this.revertMove();
    }
    return nodes;
  }
}
