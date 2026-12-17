import { useEffect, useRef } from 'react';
import { Move, PieceColor, PieceType } from './types';
import { pieceImage } from './pieces';
import { pairMoves } from './moveList';
import { PIECE_VALUES } from './utils';

/** Heavier pieces first, so a capture list reads at a glance. */
const CAPTURE_ORDER: PieceType[] = ['queen', 'rook', 'bishop', 'knight', 'pawn'];

interface CapturedPiecesProps {
  moveHistory: Move[];
  /** Whose losses to show. */
  color: PieceColor;
  /**
   * Which edge of the bar the tray hugs. The right-hand tray mirrors the left,
   * so each score sits on the inside, next to its own pieces.
   */
  align?: 'start' | 'end';
}

/**
 * Derives both sides' losses and the running material balance from the move
 * history, so nothing extra has to be kept in sync with the board.
 */
const summariseCaptures = (moveHistory: Move[]) => {
  const lost: Record<PieceColor, PieceType[]> = { white: [], black: [] };
  for (const move of moveHistory) {
    if (move.capturedPiece) lost[move.capturedPiece.color].push(move.capturedPiece.type);
  }
  const value = (types: PieceType[]) =>
    types.reduce((total, type) => total + PIECE_VALUES[type], 0);
  return { lost, advantage: (value(lost.black) - value(lost.white)) / 100 };
};

export const CapturedPieces = ({ moveHistory, color, align = 'start' }: CapturedPiecesProps) => {
  const { lost, advantage } = summariseCaptures(moveHistory);
  const pieces = [...lost[color]].sort(
    (a, b) => CAPTURE_ORDER.indexOf(a) - CAPTURE_ORDER.indexOf(b),
  );
  /*
   * One picture per kind of piece with a count beside it, rather than one per
   * piece: a full set of losses (eight pawns, plus any promoted queens) drawn
   * piece by piece is wider than a phone, and ran off the screen.
   */
  const groups = CAPTURE_ORDER.map((type) => ({
    type,
    count: pieces.filter((piece) => piece === type).length,
  })).filter((group) => group.count > 0);
  // A positive advantage favours White, so flip the sign when showing Black's.
  const lead = color === 'black' ? advantage : -advantage;

  return (
    <div
      className={`flex min-h-6 min-w-0 flex-wrap items-center gap-1 ${
        align === 'end' ? 'flex-row-reverse' : ''
      }`}
      aria-live="polite"
    >
      <span className="sr-only">
        {pieces.length
          ? `${color} has lost: ${pieces.join(', ')}`
          : `${color} has lost no pieces`}
      </span>
      {/*
        Black pieces would vanish against the page's dark background, so the
        captures sit on a strip of the board's light wood, where both colours
        read the way they do on the board itself.
      */}
      {groups.length > 0 && (
        <span
          aria-hidden="true"
          className="flex flex-wrap items-center gap-x-0.5 rounded-md bg-[#eeddc0] px-1 shadow-inner"
        >
          {groups.map(({ type, count }) => (
            <span key={type} className="flex items-end">
              <img
                src={pieceImage(color, type)}
                alt=""
                draggable={false}
                className="h-5 w-5 select-none"
              />
              {count > 1 && (
                <span className="-ml-0.5 mb-px text-[0.625rem] font-bold leading-none text-slate-700">
                  {count}
                </span>
              )}
            </span>
          ))}
        </span>
      )}
      {lead > 0 && (
        <span className="shrink-0 text-xs font-semibold tabular-nums text-slate-300">
          +{lead}
        </span>
      )}
    </div>
  );
};

interface MoveHistoryProps {
  moveHistory: Move[];
  /** The position the game began in, which sets the first move's number and side. */
  startFen: string;
  /**
   * How many moves into the game the board is showing, while an earlier
   * position is being looked at; `null` for the live game.
   */
  viewingPly?: number | null;
  /** Shows the board as it stood after the first `ply` moves. Makes each move a button. */
  onSelectPly?: (ply: number) => void;
}

/** The move list in standard algebraic notation, newest always in view. */
export const MoveHistory = ({
  moveHistory,
  startFen,
  viewingPly = null,
  onSelectPly,
}: MoveHistoryProps) => {
  const scrollRef = useRef<HTMLOListElement>(null);

  useEffect(() => {
    const node = scrollRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [moveHistory.length]);

  const pairs = pairMoves(moveHistory, startFen);

  /** One move in the list: a button that shows the board after it, where that is offered. */
  const moveCell = (move: Move | undefined, placeholder: string) => {
    if (!move) return <span className="w-16 shrink-0">{placeholder}</span>;
    const ply = moveHistory.indexOf(move) + 1;
    // The last move is the live position, so it counts as shown when nothing
    // earlier is being looked at.
    const shown = viewingPly === null ? ply === moveHistory.length : ply === viewingPly;
    if (!onSelectPly) return <span className="w-16 shrink-0">{move.san}</span>;
    return (
      <button
        type="button"
        onClick={() => onSelectPly(ply)}
        aria-current={shown ? 'step' : undefined}
        className={`-mx-1 w-16 shrink-0 rounded px-1 text-left transition hover:bg-slate-700 ${
          shown ? 'bg-sky-700/60 text-white' : ''
        }`}
      >
        {move.san}
      </button>
    );
  };

  return (
    <section className="flex min-h-0 flex-col" aria-label="Move history">
      <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
        Moves
      </h2>
      {pairs.length === 0 ? (
        <p className="text-sm text-slate-500">No moves yet.</p>
      ) : (
        <ol
          ref={scrollRef}
          className="max-h-48 min-h-0 overflow-y-auto pr-1 font-mono text-sm text-slate-200 lg:max-h-[19rem]"
        >
          {pairs.map((pair) => (
            <li key={pair.number} className="flex gap-2 py-0.5">
              <span className="w-7 shrink-0 text-right text-slate-500">
                {pair.number}.
              </span>
              {moveCell(pair.white, '…')}
              {moveCell(pair.black, '')}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
};
