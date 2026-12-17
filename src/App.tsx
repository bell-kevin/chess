import { useMemo, useState } from 'react';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  Crown,
  X,
  FileDown,
  FileUp,
  Handshake,
  Loader2,
  RotateCcw,
  Sliders,
  Trophy,
  Undo2,
} from 'lucide-react';
import { ChessBoard } from './ChessBoard';
import { difficultyLabel } from './difficulties';
import {
  DifficultyDialog,
  ExportDialog,
  LoadPositionDialog,
  NewGameDialog,
} from './GameDialogs';
import { pgnResult, toPGN } from './pgn';
import { PromotionDialog } from './PromotionDialog';
import { CapturedPieces, MoveHistory } from './GamePanels';
import { pairMoves } from './moveList';
import { isReviewing, positionAfter, Review, reviewAt } from './review';
import { WinModePanel } from './WinModePanel';
import { NewGameSettings, useChessGame } from './useChessGame';
import { Difficulty } from './types';
import { getSquareName } from './utils';

const CONTROL_BUTTON =
  'flex flex-1 basis-24 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-2.5 text-sm font-semibold shadow transition active:scale-[.98] short:flex-none short:basis-auto short:px-4';

const REVIEW_BUTTON =
  'rounded-md bg-slate-700 p-1.5 text-slate-100 transition hover:bg-slate-600 disabled:cursor-not-allowed disabled:opacity-40';

const RESULT_TEXT: Record<string, string> = {
  stalemate: 'Stalemate — the game is a draw.',
  'insufficient-material': 'Draw — neither side has enough material to mate.',
  'fifty-move': 'Draw by the fifty-move rule.',
  'threefold-repetition': 'Draw by threefold repetition.',
};

function App() {
  const controller = useChessGame();
  const {
    state,
    selected,
    candidateMoves,
    pendingPromotion,
    isThinking,
    difficulty,
    playerColor,
    canUndo,
    winMode,
    hint,
    isHinting,
    setWinMode,
    selectSquare,
    movePiece,
    completePromotion,
    cancelPromotion,
    setDifficulty,
    newGame,
    loadPosition,
    startFen,
    fen,
    resumed,
    undo,
    board,
    premoves,
    clearPremoves,
  } = controller;

  /**
   * At most one of these is open at a time. A first visit starts by setting up
   * a game; a returning one carries straight on with the game it left.
   */
  const [dialog, setDialog] = useState<
    'new-game' | 'difficulty' | 'export' | 'load-position' | null
  >(() => (resumed ? null : 'new-game'));
  const [resultDismissed, setResultDismissed] = useState(false);

  /**
   * An earlier position picked from the move list, shown on the board until the
   * player goes back to the game. It stays while the game still begins with the
   * moves that led there, so the bot replying does not end it, but undoing past
   * it does.
   */
  const [review, setReview] = useState<Review | null>(null);
  const reviewing = isReviewing(review, state.moveHistory);
  const reviewedState = useMemo(
    () => (reviewing ? positionAfter(startFen, state.moveHistory, review.ply) : null),
    [reviewing, review, startFen, state.moveHistory],
  );
  const showPly = (ply: number) => setReview(reviewAt(state.moveHistory, ply));
  const viewingPly = reviewedState && review ? review.ply : null;

  // A dismissed result banner must reappear when the next game ends, so the
  // two actions that can un-end a game clear the flag as they go. Deriving it
  // from an effect on `gameOver` would fire a second render every time.
  const startNewGame = (settings?: NewGameSettings) => {
    setResultDismissed(false);
    setDialog(null);
    setReview(null);
    newGame(settings);
  };
  const takeBackMove = () => {
    setResultDismissed(false);
    undo();
  };

  const status = (() => {
    if (state.isCheckmate) {
      return state.winner === playerColor
        ? { text: 'Checkmate — you win!', tone: 'text-emerald-300', Icon: Trophy }
        : { text: 'Checkmate — the bot wins.', tone: 'text-rose-300', Icon: Trophy };
    }
    if (state.isDraw) {
      return {
        text: RESULT_TEXT[state.result ?? ''] ?? 'The game is a draw.',
        tone: 'text-amber-200',
        Icon: Handshake,
      };
    }
    // Check outranks the thinking message: that the bot is in check is the more
    // useful fact, and it is only ever true while the bot is on the clock. The
    // spinner still turns, so the move is not mistaken for a stalled game.
    if (state.isCheck) {
      return state.currentPlayer === playerColor
        ? { text: 'You are in check', tone: 'text-rose-300', Icon: AlertCircle }
        : {
            text: 'The bot is in check',
            tone: 'text-orange-300',
            Icon: isThinking ? Loader2 : AlertCircle,
          };
    }
    if (isThinking) {
      return { text: 'Bot is thinking…', tone: 'text-violet-300', Icon: Loader2 };
    }
    return state.currentPlayer === playerColor
      ? { text: 'Your move', tone: 'text-sky-300', Icon: Crown }
      : { text: 'Bot to move', tone: 'text-violet-300', Icon: Crown };
  })();

  const chooseDifficulty = (value: Difficulty) => {
    setDifficulty(value);
    setDialog(null);
  };

  const activeLabel = difficultyLabel(difficulty);
  // One row of the move list per move number, counted from where the game began.
  const fullMoves = pairMoves(state.moveHistory, startFen).length;
  // The captured-piece trays follow the board, so they match an earlier position too.
  const shownMoves = reviewedState ? reviewedState.moveHistory : state.moveHistory;

  /** A move named the way the list shows it: `12. Nf3`, or `12... Nf6` for Black's. */
  const moveLabel = (ply: number) => {
    const move = state.moveHistory[ply - 1];
    const pairs = pairMoves(state.moveHistory.slice(0, ply), startFen);
    const pair = pairs[pairs.length - 1];
    if (!move || !pair) return '';
    return pair.black === move ? `${pair.number}... ${move.san}` : `${pair.number}. ${move.san}`;
  };

  /** Starts a game from a pasted FEN; any problem with it is shown in the dialog. */
  const startFromPosition = (fen: string, color: typeof playerColor) => {
    const problem = loadPosition(fen, color);
    if (problem === null) {
      setResultDismissed(false);
      setDialog(null);
      setReview(null);
    }
    return problem;
  };

  const exportGame = () => {
    const bot = `Chess Master (${activeLabel})`;
    const today = new Date();
    return {
      pgn: toPGN({
        startFen,
        moves: state.moveHistory,
        result: pgnResult(state),
        white: playerColor === 'white' ? 'Player' : bot,
        black: playerColor === 'black' ? 'Player' : bot,
        date: today,
        site: `${window.location.origin}${window.location.pathname}`,
      }),
      fileName: `chess-${today.toISOString().slice(0, 10)}.pgn`,
    };
  };

  return (
    <div className="min-h-dvh overflow-x-clip bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 text-slate-100">
      {/*
        `justify-start` rather than `center`: a centred flex column clips its own
        overflow at the top on a short screen, hiding the header entirely.
      */}
      <div className="mx-auto flex min-h-dvh max-w-6xl flex-col items-center gap-4 px-3 py-4 sm:px-5 short:flex-row short:items-start short:justify-center short:gap-4 short:py-2 lg:flex-row lg:items-start lg:justify-center lg:gap-8 lg:py-8">
        <div className="flex w-full flex-col items-center gap-3 short:w-auto lg:w-auto">
          {/*
            Hidden on a landscape phone: the ~40px it costs is the difference
            between a usable board and one whose last rank is off screen.
          */}
          <header className="text-center short:hidden">
            <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Chess Master</h1>
            <p className="text-sm text-slate-400">Play the AI · six difficulty levels</p>
          </header>

          {/*
            On a portrait phone the status gets a line of its own above the two
            trays: squeezed between them it wrapped, and the trays ran off the
            screen. From `sm` up, and on a landscape phone where every pixel of
            height counts, all three share one row with the status in the middle.
          */}
          <div className="grid w-full max-w-[34rem] grid-cols-2 items-center gap-x-3 gap-y-1 px-1 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] short:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
            <CapturedPieces moveHistory={shownMoves} color="white" />
            <p
              className={`order-first col-span-2 flex items-center justify-center gap-2 text-center text-sm font-semibold sm:order-none sm:col-span-1 sm:max-w-56 sm:text-base short:order-none short:col-span-1 short:max-w-48 ${status.tone}`}
              role="status"
            >
              <status.Icon
                className={`h-4 w-4 shrink-0 ${isThinking ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>{status.text}</span>
            </p>
            <CapturedPieces moveHistory={shownMoves} color="black" align="end" />
          </div>

          {reviewedState ? (
            // An earlier position, to look at only: nothing on it can be moved.
            <ChessBoard
              gameState={reviewedState}
              selected={null}
              candidateMoves={[]}
              disabled
              hint={null}
              orientation={playerColor}
              movableColor={null}
              onSquareClick={() => {}}
            />
          ) : (
            <ChessBoard
              // While moves are queued the board shows where they will leave the
              // pieces, so the next one can be planned from there.
              gameState={board === state.board ? state : { ...state, board }}
              selected={selected}
              candidateMoves={candidateMoves}
              // Left on while the bot thinks: that is when premoves are queued.
              disabled={state.gameOver || pendingPromotion !== null}
              premoves={premoves}
              onCancelPremoves={clearPremoves}
              hint={hint && { from: hint.move.from, to: hint.move.to }}
              orientation={playerColor}
              movableColor={playerColor}
              onSquareClick={selectSquare}
              onDrop={movePiece}
            />
          )}

          {reviewedState && viewingPly !== null && (
            <div
              className="flex w-full max-w-[34rem] items-center justify-between gap-2 rounded-lg bg-sky-500/10 px-3 py-1.5 text-xs text-sky-100"
              role="status"
            >
              <span>
                {viewingPly === 0
                  ? 'Looking at the starting position'
                  : `Looking at the board after ${moveLabel(viewingPly)}`}
              </span>
              <span className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => showPly(0)}
                  disabled={viewingPly === 0}
                  aria-label="Show the starting position"
                  className={REVIEW_BUTTON}
                >
                  <ChevronsLeft className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => showPly(viewingPly - 1)}
                  disabled={viewingPly === 0}
                  aria-label="Show the move before"
                  className={REVIEW_BUTTON}
                >
                  <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => showPly(viewingPly + 1)}
                  aria-label="Show the move after"
                  className={REVIEW_BUTTON}
                >
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => setReview(null)}
                  className="rounded-md bg-slate-700 px-2 py-1 font-semibold text-slate-100 transition hover:bg-slate-600"
                >
                  Back to game
                </button>
              </span>
            </div>
          )}

          {premoves.length > 0 && (
            <div className="flex w-full max-w-[34rem] items-center justify-between gap-2 rounded-lg bg-red-500/10 px-3 py-1.5 text-xs text-red-200">
              <span>
                <span className="font-semibold">
                  {premoves.length} {premoves.length === 1 ? 'premove' : 'premoves'}:
                </span>{' '}
                <span className="font-mono">
                  {premoves
                    .map((premove) => `${getSquareName(premove.from)}–${getSquareName(premove.to)}`)
                    .join(', ')}
                </span>
              </span>
              <button
                type="button"
                onClick={clearPremoves}
                className="flex shrink-0 items-center gap-1 rounded-md bg-slate-700 px-2 py-1 font-semibold text-slate-100 transition hover:bg-slate-600"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                Clear
              </button>
            </div>
          )}

          {/*
            The labels collapse to icons on a landscape phone, where three
            labelled buttons wrap onto a second row and push the board off
            screen. `aria-label` carries the meaning either way.
          */}
          <div className="flex w-full max-w-[34rem] flex-wrap justify-center gap-2">
            <button
              type="button"
              onClick={() => setDialog('new-game')}
              aria-label="Start a new game"
              className={`${CONTROL_BUTTON} bg-sky-600 hover:bg-sky-500`}
            >
              <RotateCcw className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="short:hidden">New game</span>
            </button>
            <button
              type="button"
              onClick={takeBackMove}
              disabled={!canUndo}
              aria-label="Take back your last move"
              className={`${CONTROL_BUTTON} bg-slate-700 hover:bg-slate-600 disabled:cursor-not-allowed disabled:opacity-40`}
            >
              <Undo2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="short:hidden">Undo</span>
            </button>
            <button
              type="button"
              onClick={() => setDialog('difficulty')}
              aria-label={`Change difficulty (currently ${activeLabel})`}
              className={`${CONTROL_BUTTON} bg-violet-600 hover:bg-violet-500`}
            >
              <Sliders className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="short:hidden">{activeLabel}</span>
            </button>
          </div>
        </div>

        <aside className="w-full max-w-[34rem] rounded-xl bg-slate-800/60 p-4 short:w-60 short:shrink-0 lg:w-72 lg:shrink-0">
          <div className="mb-4">
            <WinModePanel
              enabled={winMode}
              hint={hint}
              isHinting={isHinting}
              isPlayersTurn={state.currentPlayer === playerColor}
              gameOver={state.gameOver}
              onToggle={setWinMode}
            />
          </div>
          <MoveHistory
            moveHistory={state.moveHistory}
            startFen={startFen}
            viewingPly={viewingPly}
            onSelectPly={showPly}
          />
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={() => setDialog('export')}
              className="flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-slate-700/70 px-2 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-600"
            >
              <FileDown className="h-3.5 w-3.5 shrink-0 short:hidden" aria-hidden="true" />
              Export PGN
            </button>
            <button
              type="button"
              onClick={() => setDialog('load-position')}
              className="flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-slate-700/70 px-2 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-600"
            >
              <FileUp className="h-3.5 w-3.5 shrink-0 short:hidden" aria-hidden="true" />
              Load FEN
            </button>
          </div>
          <dl className="mt-4 space-y-1 border-t border-slate-700 pt-3 text-xs text-slate-400">
            <div className="flex justify-between">
              <dt>Difficulty</dt>
              <dd className="font-medium text-slate-200">{activeLabel}</dd>
            </div>
            <div className="flex justify-between">
              <dt>Move</dt>
              <dd className="font-medium text-slate-200">{state.fullmoveNumber}</dd>
            </div>
            <div className="flex justify-between">
              <dt>Halfmove clock</dt>
              <dd className="font-medium text-slate-200">{state.halfmoveClock}/100</dd>
            </div>
          </dl>
        </aside>
      </div>

      {pendingPromotion && (
        <PromotionDialog
          color={state.currentPlayer}
          onSelect={completePromotion}
          onCancel={cancelPromotion}
        />
      )}

      {dialog === 'new-game' && (
        <NewGameDialog
          playerColor={playerColor}
          difficulty={difficulty}
          onStart={startNewGame}
          onClose={() => setDialog(null)}
        />
      )}

      {dialog === 'difficulty' && (
        <DifficultyDialog
          current={difficulty}
          onSelect={chooseDifficulty}
          onClose={() => setDialog(null)}
        />
      )}

      {dialog === 'export' && (
        <ExportDialog
          {...exportGame()}
          fen={fen}
          onClose={() => setDialog(null)}
        />
      )}

      {dialog === 'load-position' && (
        <LoadPositionDialog onLoad={startFromPosition} onClose={() => setDialog(null)} />
      )}

      {state.gameOver && !resultDismissed && dialog === null && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/70 p-4">
          <div
            className="w-full max-w-sm rounded-2xl border border-slate-700 bg-slate-800 p-6 text-center text-slate-100 shadow-2xl"
            role="alertdialog"
            aria-labelledby="result-heading"
          >
            <status.Icon className="mx-auto mb-3 h-12 w-12 text-slate-300" aria-hidden="true" />
            <h2 id="result-heading" className="text-xl font-bold">
              {status.text}
            </h2>
            <p className="mt-2 text-sm text-slate-400">
              {/* Moves in the chess sense: one by each side, counted once. */}
              {fullMoves} {fullMoves === 1 ? 'move' : 'moves'} · {activeLabel}
            </p>
            <div className="mt-5 flex gap-3">
              <button
                type="button"
                onClick={() => startNewGame()}
                className="flex-1 rounded-lg bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-sky-500"
              >
                Play again
              </button>
              <button
                type="button"
                onClick={() => setResultDismissed(true)}
                className="flex-1 rounded-lg bg-slate-700 px-4 py-2.5 text-sm font-semibold text-slate-100 transition hover:bg-slate-600"
              >
                Review board
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
