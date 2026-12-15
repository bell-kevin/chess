import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChessGame, STARTING_FEN } from './ChessGame';
import { BotAnalysis } from './botProtocol';
import { BotRunner, createBotRunner } from './botRunner';
import { loadSavedGame, saveGame, toCoordinate } from './savedGame';
import {
  canPremove as isPremoveTarget,
  MAX_PREMOVES,
  playNextPremove,
  Premove,
  premoveDestinations,
  projectPremoves,
} from './premoves';
import {
  Board,
  Difficulty,
  GameState,
  Move,
  PieceColor,
  Position,
  PromotionPiece,
} from './types';
import { getOppositeColor, isSamePosition } from './utils';

/** A pawn move waiting on the player to choose what it becomes. */
export interface PendingPromotion {
  from: Position;
  to: Position;
}

/**
 * What win mode is showing: the move to play now, and what the search made of
 * the position behind it.
 */
export interface WinHint {
  /** The recommended move, taken from the game's own legal move list. */
  move: Move;
  /** Centipawns from the player's point of view; positive means they are better. */
  score: number;
  /** Moves to mate: positive the player gives it, negative they receive it. */
  mateIn: number | null;
  /** How deep the search got, in plies. */
  depth: number;
  /** The expected continuation in algebraic notation, recommended move first. */
  line: string[];
}

/** What a new game is set up with; anything left out stays as it was. */
export interface NewGameSettings {
  playerColor?: PieceColor;
  difficulty?: Difficulty;
}

export interface ChessGameController {
  state: GameState;
  /**
   * The board to draw: the real one, with any queued premoves already made on
   * it so the player can see where their pieces will be.
   */
  board: Board;
  /** Moves queued while the bot thinks, played in order as each turn comes. */
  premoves: Premove[];
  clearPremoves: () => void;
  selected: Position | null;
  /** Legal moves from the selected square, for highlighting. */
  candidateMoves: Move[];
  pendingPromotion: PendingPromotion | null;
  isThinking: boolean;
  difficulty: Difficulty;
  /** The side the player has; the bot plays the other. */
  playerColor: PieceColor;
  /** Where the current game began: the standard position, or a loaded FEN. */
  startFen: string;
  /** The position on the board now, as FEN. */
  fen: string;
  /** True when this game was carried over from an earlier visit. */
  resumed: boolean;
  canUndo: boolean;
  /** Whether the winning move is being shown to the player. */
  winMode: boolean;
  /** The move to play, once win mode has found one for this position. */
  hint: WinHint | null;
  /** True while the hint for the current position is still being searched. */
  isHinting: boolean;
  setWinMode: (on: boolean) => void;
  selectSquare: (position: Position) => void;
  /** Plays a piece dragged from `from` and dropped on `to`, if that is legal. */
  movePiece: (from: Position, to: Position) => void;
  completePromotion: (piece: PromotionPiece) => void;
  cancelPromotion: () => void;
  setDifficulty: (difficulty: Difficulty) => void;
  newGame: (settings?: NewGameSettings) => void;
  /**
   * Starts a game from a FEN, with the player on `playerColor`. Returns what is
   * wrong with the FEN if it cannot be played from, or `null` once loaded.
   */
  loadPosition: (fen: string, playerColor: PieceColor) => string | null;
  undo: () => void;
}

/** Keeps the bot from answering instantly, which reads as jarring. */
const MIN_THINKING_MS = 350;

/**
 * How long a premove waits after the bot's move lands, so the player sees the
 * bot's move before their own answers it.
 */
const PREMOVE_DELAY_MS = 250;

const NO_PREMOVES: Premove[] = [];

/**
 * Matches an analysis back onto the game's own legal moves, so the hint carries
 * the piece, the capture and the castling flag that describing it needs.
 * Returns `null` when the position no longer contains that move, which is what
 * a reply that outlived its board looks like.
 */
const toHint = (game: ChessGame, analysis: BotAnalysis): WinHint | null => {
  const move = game
    .getLegalMovesFrom(analysis.move.from)
    .find(
      (candidate) =>
        isSamePosition(candidate.to, analysis.move.to) &&
        candidate.promotion === analysis.move.promotion,
    );
  if (!move) return null;

  return {
    move,
    score: analysis.score,
    mateIn: analysis.mateIn,
    depth: analysis.depth,
    line: analysis.line,
  };
};

export const useChessGame = (): ChessGameController => {
  // Picks up the game saved on the last visit, if there is a usable one.
  const [resumed] = useState(() => loadSavedGame());
  const [game] = useState(() => resumed?.game ?? new ChessGame());
  const [startFen, setStartFen] = useState(resumed?.saved.startFen ?? STARTING_FEN);

  const [state, setState] = useState<GameState>(() => game.getGameState());
  const [selected, setSelected] = useState<Position | null>(null);
  const [queuedPremoves, setPremoves] = useState<Premove[]>([]);
  const [pendingPromotion, setPendingPromotion] = useState<PendingPromotion | null>(
    null,
  );
  const [difficulty, setDifficultyState] = useState<Difficulty>(
    resumed?.saved.difficulty ?? 'medium',
  );
  const [playerColor, setPlayerColor] = useState<PieceColor>(
    resumed?.saved.playerColor ?? 'white',
  );
  const botColor = getOppositeColor(playerColor);
  const [winMode, setWinMode] = useState(resumed?.saved.winMode ?? false);
  /**
   * A hint together with the state it was searched for. Holding the two
   * together is what lets `hint` below be derived rather than cleared by hand:
   * a result for any other position simply stops matching.
   */
  const [hintResult, setHintResult] = useState<{
    position: GameState;
    hint: WinHint | null;
  } | null>(null);

  const isThinking = state.currentPlayer === botColor && !state.gameOver;

  const runnerRef = useRef<BotRunner | null>(null);
  /**
   * Created on demand rather than during render: StrictMode mounts, unmounts
   * and remounts in development, and a runner disposed by that first unmount
   * would otherwise never be replaced.
   */
  const getRunner = useCallback((): BotRunner => {
    if (!runnerRef.current) runnerRef.current = createBotRunner();
    return runnerRef.current;
  }, []);

  /**
   * Incremented whenever the player changes the position out from under an
   * in-flight search (new game, undo, difficulty change). A reply carrying an
   * older token is discarded rather than played.
   */
  const turnToken = useRef(0);
  /** The same guard for hints, kept apart so the two never invalidate each other. */
  const hintToken = useRef(0);

  useEffect(
    () => () => {
      turnToken.current += 1;
      hintToken.current += 1;
      runnerRef.current?.dispose();
      runnerRef.current = null;
    },
    [],
  );

  const sync = useCallback(() => {
    setState(game.getGameState());
  }, [game]);

  const invalidateSearch = useCallback(() => {
    turnToken.current += 1;
  }, []);

  /**
   * While the bot thinks, the player can queue moves of their own. A finished
   * game keeps none, so a queue left over from it simply stops counting.
   */
  const premoves = state.gameOver ? NO_PREMOVES : queuedPremoves;
  const canQueue =
    !state.gameOver && pendingPromotion === null && state.currentPlayer !== playerColor;
  const board = useMemo(
    () => (premoves.length > 0 ? projectPremoves(state.board, premoves) : state.board),
    [premoves, state.board],
  );

  // Computed on every render rather than memoised: the engine caches its legal
  // move list internally, and memoising on `selected` alone would serve stale
  // moves the moment the board changed underneath a live selection. While
  // the bot thinks they are the squares the selected piece can be premoved to.
  const selectedPiece = selected ? board[selected.row][selected.col] : null;
  const candidateMoves: Move[] = !selected
    ? []
    : canQueue
      ? selectedPiece && selectedPiece.color === playerColor
        ? premoveDestinations(board, selected).map((to) => ({
            from: selected,
            to,
            piece: selectedPiece,
            capturedPiece: board[to.row][to.col] ?? undefined,
          }))
        : []
      : game.getLegalMovesFrom(selected);

  const showsHint =
    winMode &&
    !state.gameOver &&
    state.currentPlayer === playerColor &&
    pendingPromotion === null;
  // Matching on the state the search was given, rather than on a flag cleared
  // by hand, is what stops a hint from ever outliving the board it describes.
  const isHintCurrent = hintResult?.position === state;
  const hint = showsHint && isHintCurrent ? hintResult.hint : null;

  const canMove = !state.gameOver && !pendingPromotion && state.currentPlayer === playerColor;

  /**
   * Plays the player's move from `from` to `to` if it is legal, and reports
   * whether it was. A promotion is held until the player picks a piece.
   */
  const tryMove = useCallback(
    (from: Position, to: Position): boolean => {
      const move = game
        .getLegalMovesFrom(from)
        .find((candidate) => isSamePosition(candidate.to, to));
      if (!move || move.piece.color !== playerColor) return false;

      setSelected(null);
      if (move.promotion) {
        setPendingPromotion({ from, to });
        return true;
      }
      game.makeMove(move.from, move.to);
      sync();
      return true;
    },
    [game, playerColor, sync],
  );

  /** Queues a premove if the piece on `from` can go to `to`, and reports whether it did. */
  const tryPremove = useCallback(
    (from: Position, to: Position): boolean => {
      const piece = board[from.row][from.col];
      if (!piece || piece.color !== playerColor) return false;
      if (premoves.length >= MAX_PREMOVES || !isPremoveTarget(board, from, to)) return false;
      setPremoves([...premoves, { from, to }]);
      setSelected(null);
      return true;
    },
    [board, playerColor, premoves],
  );

  const clearPremoves = useCallback(() => {
    setPremoves([]);
    setSelected(null);
  }, []);

  /** Picks pieces and queues premoves on the board as it will stand after them. */
  const selectPremoveSquare = useCallback(
    (position: Position) => {
      if (selected) {
        if (isSamePosition(selected, position)) {
          setSelected(null);
          return;
        }
        if (tryPremove(selected, position)) return;
      }
      const piece = board[position.row][position.col];
      setSelected(piece && piece.color === playerColor ? position : null);
    },
    [board, playerColor, selected, tryPremove],
  );

  const selectSquare = useCallback(
    (position: Position) => {
      if (canQueue) {
        selectPremoveSquare(position);
        return;
      }
      if (!canMove) return;

      if (selected) {
        if (isSamePosition(selected, position)) {
          setSelected(null);
          return;
        }
        if (tryMove(selected, position)) return;
      }

      // Selecting one of your own pieces always re-targets, even mid-selection.
      const piece = game.getPieceAt(position);
      setSelected(piece && piece.color === playerColor ? position : null);
    },
    [canMove, canQueue, game, playerColor, selectPremoveSquare, selected, tryMove],
  );

  const movePiece = useCallback(
    (from: Position, to: Position) => {
      if (canQueue) {
        if (!tryPremove(from, to)) setSelected(from);
        return;
      }
      if (!canMove) return;
      // A drop that is not a legal move puts the piece back, still selected,
      // so its moves stay on show for another try.
      if (!tryMove(from, to)) setSelected(from);
    },
    [canMove, canQueue, tryMove, tryPremove],
  );

  /** Plays the first queued premove once the turn comes back to the player. */
  const premoveDue =
    premoves.length > 0 &&
    !state.gameOver &&
    pendingPromotion === null &&
    state.currentPlayer === playerColor;
  useEffect(() => {
    if (!premoveDue) return;
    const timer = setTimeout(() => {
      setPremoves(playNextPremove(game, premoves, playerColor));
      setSelected(null);
      sync();
    }, PREMOVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [game, playerColor, premoveDue, premoves, sync]);

  const completePromotion = useCallback(
    (piece: PromotionPiece) => {
      if (!pendingPromotion) return;
      game.makeMove(pendingPromotion.from, pendingPromotion.to, piece);
      setPendingPromotion(null);
      setSelected(null);
      sync();
    },
    [game, pendingPromotion, sync],
  );

  const cancelPromotion = useCallback(() => {
    setPendingPromotion(null);
    setSelected(null);
  }, []);

  /**
   * Starts again from the beginning. When the player takes Black the bot
   * moves first, as soon as the new state is in.
   */
  const newGame = useCallback(
    (settings: NewGameSettings = {}) => {
      invalidateSearch();
      if (settings.playerColor) setPlayerColor(settings.playerColor);
      if (settings.difficulty) setDifficultyState(settings.difficulty);
      setStartFen(STARTING_FEN);
      game.reset();
      setPremoves([]);
      setSelected(null);
      setPendingPromotion(null);
      sync();
    },
    [game, invalidateSearch, sync],
  );

  const loadPosition = useCallback(
    (fen: string, color: PieceColor): string | null => {
      const problem = ChessGame.validateFEN(fen);
      if (problem) return problem;
      invalidateSearch();
      // Stored as this engine writes it, with both move counters filled in.
      const start = new ChessGame(fen, { trackRepetition: false }).toFEN();
      setPlayerColor(color);
      setStartFen(start);
      game.reset(start);
      setPremoves([]);
      setSelected(null);
      setPendingPromotion(null);
      sync();
      return null;
    },
    [game, invalidateSearch, sync],
  );

  // Every change is saved as it happens, so closing the tab or reloading the
  // page never loses the game.
  useEffect(() => {
    saveGame({
      version: 1,
      startFen,
      moves: state.moveHistory.map(toCoordinate),
      playerColor,
      difficulty,
      winMode,
    });
  }, [difficulty, playerColor, startFen, state, winMode]);

  /** Whether the player has a move of their own on the board to take back. */
  const hasPlayerMove = state.moveHistory.some((move) => move.piece.color === playerColor);

  /**
   * Takes back the player's last move and the bot's reply to it, if it has
   * made one, so the player always lands back on their own turn. As Black,
   * the bot's opening move is never taken back on its own: there would be
   * nothing for the player to do but watch it play again.
   */
  const undo = useCallback(() => {
    invalidateSearch();
    if (!hasPlayerMove) return;

    do {
      game.undoLastMove();
    } while (game.getCurrentPlayer() !== playerColor && game.getMoveHistory().length > 0);

    setPremoves([]);
    setSelected(null);
    setPendingPromotion(null);
    sync();
  }, [game, hasPlayerMove, invalidateSearch, playerColor, sync]);

  const setDifficulty = useCallback(
    (next: Difficulty) => {
      invalidateSearch();
      setDifficultyState(next);
    },
    [invalidateSearch],
  );

  // Drive the bot whenever it is its turn.
  useEffect(() => {
    if (state.currentPlayer !== botColor || state.gameOver) return;

    const runner = getRunner();
    const token = ++turnToken.current;
    let cancelled = false;
    const startedAt = Date.now();
    const fen = game.toFEN();
    // The FEN carries no history, so the positions that could repeat travel
    // alongside it; without them a winning bot shuffles into a draw.
    const history = game.getRepetitionHistory();

    runner
      .requestMove(fen, difficulty, { history })
      .then((move) => {
        if (cancelled || token !== turnToken.current) return;

        const settle = () => {
          if (cancelled || token !== turnToken.current) return;
          if (!move) return;
          // The engine validates, so an unexpected reply is dropped rather
          // than trusted; the effect will simply run again.
          if (game.makeMove(move.from, move.to, move.promotion)) sync();
        };

        const elapsed = Date.now() - startedAt;
        if (elapsed >= MIN_THINKING_MS) settle();
        else setTimeout(settle, MIN_THINKING_MS - elapsed);
      })
      .catch((error) => {
        console.error('Chess bot failed:', error);
      });

    return () => {
      cancelled = true;
    };
  }, [botColor, difficulty, game, getRunner, state.currentPlayer, state.gameOver, sync]);

  /**
   * Win mode: search the position from the player's side whenever it is their
   * turn. `state` is a fresh object after every move, so this re-runs on its
   * own as the game goes on.
   */
  useEffect(() => {
    const token = ++hintToken.current;
    if (!showsHint) return;

    const position = state;
    getRunner()
      .requestAnalysis(game.toFEN(), { history: game.getRepetitionHistory() })
      .then((analysis) => {
        if (token !== hintToken.current) return;
        setHintResult({ position, hint: analysis ? toHint(game, analysis) : null });
      })
      .catch((error) => {
        console.error('Win mode analysis failed:', error);
      });
  }, [game, getRunner, showsHint, state]);

  return {
    state,
    board,
    premoves,
    clearPremoves,
    selected,
    candidateMoves,
    pendingPromotion,
    isThinking,
    difficulty,
    playerColor,
    startFen,
    fen: game.toFEN(),
    resumed: resumed !== null,
    canUndo: hasPlayerMove && !isThinking,
    winMode,
    hint,
    isHinting: showsHint && !isHintCurrent,
    setWinMode,
    selectSquare,
    movePiece,
    completePromotion,
    cancelPromotion,
    setDifficulty,
    newGame,
    loadPosition,
    undo,
  };
};
