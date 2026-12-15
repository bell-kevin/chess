import { useCallback, useEffect, useRef, useState } from 'react';
import { GameState, Move, Piece, PieceColor, Position } from './types';
import { pieceImage } from './pieces';
import {
  FILES,
  getSquareColor,
  getSquareName,
  isSamePosition,
  PIECE_NAMES,
} from './utils';

interface ChessBoardProps {
  gameState: GameState;
  selected: Position | null;
  candidateMoves: Move[];
  /** Blocks input while the bot is thinking or a dialog is open. */
  disabled: boolean;
  /** The move win mode is recommending, drawn as an arrow. */
  hint: { from: Position; to: Position } | null;
  /** Which side sits at the bottom of the board. White unless the player is Black. */
  orientation?: PieceColor;
  /** Whose pieces can be picked up and dragged; `null` for nobody's. */
  movableColor?: PieceColor | null;
  onSquareClick: (position: Position) => void;
  /** A piece dragged from `from` and let go over `to`. */
  onDrop?: (from: Position, to: Position) => void;
  /** Moves queued to play once the bot has moved; their squares are tinted. */
  premoves?: { from: Position; to: Position }[];
  /** A right-click on the board, which clears queued premoves as on other sites. */
  onCancelPremoves?: () => void;
}

const ROWS = [0, 1, 2, 3, 4, 5, 6, 7];

/**
 * How far, in pixels, a press has to travel before it counts as a drag. Below
 * it the press is a click, so a slightly shaky tap still selects the piece.
 */
const DRAG_THRESHOLD = 4;

/**
 * Where a board square is drawn: the same square from White's side, turned
 * half a revolution from Black's. The conversion is its own inverse, so it
 * also turns a drawn position back into a board square.
 */
const orient = (position: Position, orientation: PieceColor): Position =>
  orientation === 'white'
    ? position
    : { row: 7 - position.row, col: 7 - position.col };

/** A piece being dragged: where it came from, and where the pointer is now. */
interface Drag {
  from: Position;
  piece: Piece;
  /** Pointer position relative to the board's top left corner, in pixels. */
  x: number;
  y: number;
  /** The square under the pointer, if it is over the board. */
  over: Position | null;
}

const HINT_COLOUR = '#34d399';
/** Traced under the arrow so it stays readable over both shades of square. */
const HINT_CASING = 'rgba(15, 23, 42, 0.55)';

/**
 * Win mode's arrow, from the piece to the square it should go to. Takes the
 * squares as they are drawn (see `orient`) and works in units of one square,
 * so it scales with the board and never has to measure the DOM.
 */
const HintArrow = ({ from, to }: { from: Position; to: Position }) => {
  const start = { x: from.col + 0.5, y: from.row + 0.5 };
  const end = { x: to.col + 0.5, y: to.row + 0.5 };
  const length = Math.hypot(end.x - start.x, end.y - start.y) || 1;
  const step = { x: (end.x - start.x) / length, y: (end.y - start.y) / length };

  // Started clear of the piece and stopped short of the target square's centre,
  // so the arrow points at what is on it rather than covering it.
  const tail = { x: start.x + step.x * 0.36, y: start.y + step.y * 0.36 };
  const head = { x: end.x - step.x * 0.24, y: end.y - step.y * 0.24 };

  /**
   * Both heads point at the same spot, because `refX` lines the tip of the
   * path up with the end of the line it is on. A marker is measured in stroke
   * widths, so the casing's size is scaled down by the same amount its stroke
   * is wider: what shows of it is a rim, not a second arrowhead.
   */
  const arrowhead = (id: string, fill: string, size: number) => (
    <marker
      id={id}
      viewBox="0 0 10 10"
      refX="9"
      refY="5"
      markerWidth={size}
      markerHeight={size}
      orient="auto"
    >
      <path d="M0,1 L9,5 L0,9 Z" fill={fill} />
    </marker>
  );

  return (
    <svg
      viewBox="0 0 8 8"
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-10 h-full w-full"
    >
      <defs>
        {/* A marker resolves `currentColor` where it is defined, not where it is
            used, so the two arrowheads carry their colours outright. */}
        {arrowhead('win-hint-casing', HINT_CASING, 2.5)}
        {arrowhead('win-hint-head', HINT_COLOUR, 3.6)}
      </defs>
      <line
        x1={tail.x}
        y1={tail.y}
        x2={head.x}
        y2={head.y}
        stroke={HINT_CASING}
        strokeWidth={0.26}
        strokeLinecap="round"
        markerEnd="url(#win-hint-casing)"
      />
      <line
        x1={tail.x}
        y1={tail.y}
        x2={head.x}
        y2={head.y}
        stroke={HINT_COLOUR}
        strokeWidth={0.15}
        strokeLinecap="round"
        markerEnd="url(#win-hint-head)"
      />
    </svg>
  );
};

export const ChessBoard = (props: ChessBoardProps) => {
  const {
    gameState,
    selected,
    candidateMoves,
    disabled,
    hint,
    orientation = 'white',
    movableColor = null,
    onSquareClick,
    premoves = [],
    onCancelPremoves,
  } = props;
  const { board, lastMove, isCheck, currentPlayer } = gameState;

  /**
   * Roving tabindex: the board is one tab stop and the arrow keys move within
   * it, rather than making the player press Tab sixty-four times. It starts on
   * the king of whichever side is at the bottom.
   */
  const [focusedSquare, setFocusedSquare] = useState<Position>(() => ({
    row: orientation === 'white' ? 7 : 0,
    col: 4,
  }));
  const boardRef = useRef<HTMLDivElement>(null);

  const [drag, setDrag] = useState<Drag | null>(null);
  /**
   * The latest props, for the window listeners a drag installs: they outlive
   * the render that installed them, and must not act on stale callbacks.
   */
  const latest = useRef(props);
  useEffect(() => {
    latest.current = props;
  });
  /** Set while a finished drag's trailing click must be ignored. */
  const suppressClick = useRef(false);
  /** Removes the listeners of a drag in progress; also run on unmount. */
  const endPress = useRef<(() => void) | null>(null);
  useEffect(() => () => endPress.current?.(), []);

  const focusSquare = useCallback((position: Position) => {
    setFocusedSquare(position);
    const selector = `[data-square="${getSquareName(position)}"]`;
    boardRef.current?.querySelector<HTMLButtonElement>(selector)?.focus();
  }, []);

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent, position: Position) => {
      const deltas: Record<string, [number, number]> = {
        ArrowUp: [-1, 0],
        ArrowDown: [1, 0],
        ArrowLeft: [0, -1],
        ArrowRight: [0, 1],
      };
      const delta = deltas[event.key];
      if (!delta) return;
      event.preventDefault();
      // The arrows move across the board as it is drawn, so work in drawn
      // positions and turn the result back into a board square.
      const drawn = orient(position, orientation);
      focusSquare(
        orient(
          {
            row: Math.min(7, Math.max(0, drawn.row + delta[0])),
            col: Math.min(7, Math.max(0, drawn.col + delta[1])),
          },
          orientation,
        ),
      );
    },
    [focusSquare, orientation],
  );

  /**
   * Starts watching a press on one of the player's pieces. It stays a click
   * until the pointer travels `DRAG_THRESHOLD` pixels; then the piece follows
   * the pointer, and letting go over another square plays the move there.
   * Letting go anywhere else puts the piece back.
   */
  const handlePointerDown = (event: React.PointerEvent, position: Position) => {
    if (disabled || event.button !== 0 || !movableColor) return;
    const piece = board[position.row][position.col];
    if (!piece || piece.color !== movableColor) return;
    endPress.current?.();

    const pointerId = event.pointerId;
    const startX = event.clientX;
    const startY = event.clientY;
    let dragging = false;

    const locate = (clientX: number, clientY: number) => {
      const rect = boardRef.current?.getBoundingClientRect();
      if (!rect) return null;
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      const col = Math.floor((x / rect.width) * 8);
      const row = Math.floor((y / rect.height) * 8);
      const over =
        row >= 0 && row < 8 && col >= 0 && col < 8
          ? orient({ row, col }, latest.current.orientation ?? 'white')
          : null;
      return { x, y, over };
    };

    const onMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      if (!dragging) {
        const distance = Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY);
        if (distance < DRAG_THRESHOLD) return;
        dragging = true;
        // Picking the piece up selects it, which is what shows its moves.
        const current = latest.current.selected;
        if (!current || !isSamePosition(current, position)) {
          latest.current.onSquareClick(position);
        }
      }
      const where = locate(moveEvent.clientX, moveEvent.clientY);
      if (where) setDrag({ from: position, piece, ...where });
    };

    const finish = (upEvent: PointerEvent, cancelled: boolean) => {
      if (upEvent.pointerId !== pointerId) return;
      cleanup();
      if (!dragging) return;
      setDrag(null);
      // The browser follows a drag that ends on its own square with a click,
      // which would deselect the piece; swallow it, but only that one.
      suppressClick.current = true;
      setTimeout(() => {
        suppressClick.current = false;
      }, 0);
      if (cancelled) return;
      const target = locate(upEvent.clientX, upEvent.clientY)?.over;
      if (target && !isSamePosition(target, position)) {
        latest.current.onDrop?.(position, target);
      }
    };

    const onUp = (upEvent: PointerEvent) => finish(upEvent, false);
    const onCancel = (cancelEvent: PointerEvent) => finish(cancelEvent, true);
    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      endPress.current = null;
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    endPress.current = () => {
      cleanup();
      setDrag(null);
    };
  };

  // A drag cannot survive the board being disabled under it, as it is when the
  // move it made hands the turn to the bot.
  useEffect(() => {
    if (disabled) endPress.current?.();
  }, [disabled]);

  const renderSquare = (position: Position, drawn: Position) => {
    const { row, col } = position;
    const piece = board[row][col];
    const squareName = getSquareName(position);

    const isSelected = selected !== null && isSamePosition(selected, position);
    const move = candidateMoves.find((candidate) =>
      isSamePosition(candidate.to, position),
    );
    // An en passant target square is empty but is still a capture.
    const isCapture = Boolean(move?.capturedPiece);
    const isLastMove =
      lastMove !== null &&
      (isSamePosition(lastMove.from, position) || isSamePosition(lastMove.to, position));
    const isCheckedKing =
      isCheck && piece?.type === 'king' && piece.color === currentPlayer;
    const isPremoveSquare = premoves.some(
      (premove) => isSamePosition(premove.from, position) || isSamePosition(premove.to, position),
    );
    const isHintFrom = hint !== null && isSamePosition(hint.from, position);
    const isHintTo = hint !== null && isSamePosition(hint.to, position);
    const isDragOrigin = drag !== null && isSamePosition(drag.from, position);
    const isDropTarget =
      drag !== null && drag.over !== null && isSamePosition(drag.over, position) && Boolean(move);
    const isMovable =
      !disabled && movableColor !== null && piece !== null && piece.color === movableColor;

    // Exactly one background class is emitted: two competing Tailwind
    // backgrounds resolve by stylesheet order, not by the order they are
    // concatenated here, which made the check highlight unreliable.
    // The hint outranks the last move: it is the thing the player turned win
    // mode on to see, and the arrow between the two squares tints them anyway.
    let background: string;
    if (isCheckedKing) background = 'bg-rose-400/90';
    else if (isSelected) background = 'bg-sky-400/70';
    else if (isPremoveSquare) background = 'bg-red-400/60';
    else if (isHintFrom || isHintTo) background = 'bg-emerald-400/55';
    else if (isLastMove) background = 'bg-amber-300/50';
    else background = getSquareColor(row, col) === 'light' ? 'bg-[#eeddc0]' : 'bg-[#b48761]';

    // Win mode is no use to a screen reader as an arrow, so both of its
    // squares say what they are.
    const hintLabel = isHintFrom
      ? ', the move to play'
      : isHintTo
        ? ', where the recommended move goes'
        : '';
    const premoveLabel = isPremoveSquare ? ', premove' : '';
    const label = piece
      ? `${squareName}, ${piece.color} ${PIECE_NAMES[piece.type]}${
          move ? (isCapture ? ', capture' : ', move here') : ''
        }${hintLabel}${premoveLabel}`
      : `${squareName}, empty${move ? ', move here' : ''}${hintLabel}${premoveLabel}`;

    const isFocusTarget = isSamePosition(focusedSquare, position);
    const coordinateTone =
      getSquareColor(row, col) === 'light' ? 'text-[#b48761]' : 'text-[#eeddc0]';

    return (
      <button
        type="button"
        data-square={squareName}
        // Only the focused square is tabbable, so the board is one tab stop.
        tabIndex={isFocusTarget ? 0 : -1}
        aria-label={label}
        aria-pressed={isSelected}
        disabled={disabled}
        onPointerDown={(event) => handlePointerDown(event, position)}
        onClick={() => {
          if (suppressClick.current) return;
          setFocusedSquare(position);
          onSquareClick(position);
        }}
        onKeyDown={(event) => handleKeyDown(event, position)}
        className={`board-square relative flex aspect-square w-full items-center justify-center ${background} ${
          move ? (isCapture ? 'capture-hint' : 'move-hint') : isHintTo ? 'win-hint-to' : ''
        } ${isDropTarget ? 'drop-target' : ''} ${
          // A piece the player can pick up must not scroll the page when it is
          // dragged by touch; every other square still scrolls as normal.
          isMovable ? 'cursor-grab touch-none' : disabled ? 'cursor-default' : 'cursor-pointer'
        } transition-colors duration-150`}
      >
        {/* Coordinates live inside the board so nothing can overflow the frame,
            and sit above the piece so a full-size piece never hides them.
            Ranks run up the left edge and files along the bottom edge as the
            board is drawn, whichever side is at the bottom. */}
        {drawn.col === 0 && (
          <span
            aria-hidden="true"
            className={`board-coordinate pointer-events-none absolute z-[1] left-[6%] top-[4%] font-semibold ${coordinateTone}`}
          >
            {8 - row}
          </span>
        )}
        {drawn.row === 7 && (
          <span
            aria-hidden="true"
            className={`board-coordinate pointer-events-none absolute z-[1] bottom-[4%] right-[6%] font-semibold ${coordinateTone}`}
          >
            {FILES[col]}
          </span>
        )}

        {piece && (
          <img
            src={pieceImage(piece.color, piece.type)}
            alt=""
            draggable={false}
            // The piece being dragged leaves a ghost behind on its square.
            className={`pointer-events-none h-full w-full select-none ${
              isDragOrigin ? 'opacity-30' : ''
            }`}
          />
        )}
      </button>
    );
  };

  // A grid of rows of cells, which is the structure screen readers expect of
  // `role="grid"`: it is what lets them announce a square's rank and file and
  // move by row and column. The buttons sit inside the cells, because a
  // button may not itself take the gridcell role. Rows and cells come in the
  // order they are drawn, so a screen reader reads the board the way it looks.
  return (
    <div
      ref={boardRef}
      role="grid"
      aria-label="Chess board"
      onContextMenu={(event) => {
        if (premoves.length === 0 || !onCancelPremoves) return;
        event.preventDefault();
        onCancelPremoves();
      }}
      className={`board-frame relative flex flex-col overflow-hidden rounded-lg shadow-2xl ring-4 ring-[#7a5230] ${
        drag ? 'cursor-grabbing' : ''
      }`}
    >
      {ROWS.map((drawnRow) => (
        <div key={drawnRow} role="row" className="grid grid-cols-8">
          {ROWS.map((drawnCol) => {
            const drawn = { row: drawnRow, col: drawnCol };
            const position = orient(drawn, orientation);
            return (
              <div key={drawnCol} role="gridcell">
                {renderSquare(position, drawn)}
              </div>
            );
          })}
        </div>
      ))}
      {hint && (
        <HintArrow from={orient(hint.from, orientation)} to={orient(hint.to, orientation)} />
      )}
      {drag && (
        <img
          src={pieceImage(drag.piece.color, drag.piece.type)}
          alt=""
          draggable={false}
          aria-hidden="true"
          className="pointer-events-none absolute z-20 h-[12.5%] w-[12.5%] -translate-x-1/2 -translate-y-1/2 scale-110 select-none drop-shadow-lg"
          style={{ left: drag.x, top: drag.y }}
        />
      )}
    </div>
  );
};
