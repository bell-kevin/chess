import { ReactNode, useEffect, useState } from 'react';
import { Check, Copy, Download, Shuffle } from 'lucide-react';
import { DIFFICULTIES } from './difficulties';
import { NewGameSettings } from './useChessGame';
import { pieceImage } from './pieces';
import { Difficulty, PieceColor } from './types';

interface ModalProps {
  labelledBy: string;
  onClose: () => void;
  children: ReactNode;
}

/**
 * The shell every dialog shares: a dimmed backdrop that closes it, Escape to
 * close it, and a panel that scrolls on a short screen rather than running off
 * it.
 */
export const Modal = ({ labelledBy, onClose, children }: ModalProps) => {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-950/70 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby={labelledBy}
      onClick={onClose}
    >
      <div
        className="my-auto w-full max-w-md rounded-2xl border border-slate-700 bg-slate-800 p-5 text-slate-100 shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );
};

interface DifficultyListProps {
  current: Difficulty;
  onSelect: (difficulty: Difficulty) => void;
}

const DifficultyList = ({ current, onSelect }: DifficultyListProps) => (
  <div className="space-y-2">
    {DIFFICULTIES.map((entry) => (
      <button
        key={entry.value}
        type="button"
        onClick={() => onSelect(entry.value)}
        aria-pressed={entry.value === current}
        className={`w-full rounded-xl border-2 p-3 text-left transition ${
          entry.value === current
            ? 'border-sky-500 bg-sky-500/15'
            : 'border-slate-700 bg-slate-900/40 hover:border-sky-400 hover:bg-slate-700/60'
        }`}
      >
        <span className="block font-semibold text-slate-100">{entry.label}</span>
        <span className="mt-0.5 block text-sm text-slate-400">{entry.description}</span>
      </button>
    ))}
  </div>
);

const SECONDARY_BUTTON =
  'w-full rounded-lg px-3 py-2 text-sm font-medium text-slate-400 transition hover:bg-slate-700 hover:text-slate-100';

interface DifficultyDialogProps {
  current: Difficulty;
  onSelect: (difficulty: Difficulty) => void;
  onClose: () => void;
}

/** Changes the bot's strength in the middle of a game, without restarting it. */
export const DifficultyDialog = ({ current, onSelect, onClose }: DifficultyDialogProps) => (
  <Modal labelledBy="difficulty-heading" onClose={onClose}>
    <h2 id="difficulty-heading" className="mb-4 text-center text-xl font-bold text-slate-100">
      Choose a difficulty
    </h2>
    <DifficultyList current={current} onSelect={onSelect} />
    {/* Opening this mid-game must be escapable without changing anything. */}
    <button type="button" onClick={onClose} className={`mt-4 ${SECONDARY_BUTTON}`}>
      Keep playing
    </button>
  </Modal>
);

type ColorChoice = PieceColor | 'random';

const COLOR_CHOICES: { value: ColorChoice; label: string }[] = [
  { value: 'white', label: 'White' },
  { value: 'random', label: 'Random' },
  { value: 'black', label: 'Black' },
];

const MOVES_PER_TURN_CHOICES: { value: number; label: string; detail: string }[] = [
  { value: 1, label: '1', detail: 'Normal' },
  { value: 2, label: '2', detail: 'Double' },
  { value: 3, label: '3', detail: 'Triple' },
];

interface NewGameDialogProps {
  playerColor: PieceColor;
  difficulty: Difficulty;
  movesPerTurn: number;
  onStart: (settings: Required<NewGameSettings>) => void;
  onClose: () => void;
  /** Injectable for tests; decides the colour when the player picks Random. */
  random?: () => number;
}

/**
 * Sets up a new game: which side the player takes and how strong the bot is.
 * Nothing changes until Start, so it can be opened mid-game and closed again.
 */
export const NewGameDialog = ({
  playerColor,
  difficulty,
  movesPerTurn,
  onStart,
  onClose,
  random = Math.random,
}: NewGameDialogProps) => {
  const [color, setColor] = useState<ColorChoice>(playerColor);
  const [level, setLevel] = useState<Difficulty>(difficulty);
  const [perTurn, setPerTurn] = useState(movesPerTurn);

  const start = () => {
    const chosen: PieceColor =
      color === 'random' ? (random() < 0.5 ? 'white' : 'black') : color;
    onStart({ playerColor: chosen, difficulty: level, movesPerTurn: perTurn });
  };

  return (
    <Modal labelledBy="new-game-heading" onClose={onClose}>
      <h2 id="new-game-heading" className="mb-4 text-center text-xl font-bold text-slate-100">
        New game
      </h2>

      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
        Play as
      </h3>
      <div className="mb-5 grid grid-cols-3 gap-2" role="group" aria-label="Play as">
        {COLOR_CHOICES.map((choice) => (
          <button
            key={choice.value}
            type="button"
            onClick={() => setColor(choice.value)}
            aria-pressed={color === choice.value}
            className={`flex flex-col items-center gap-1 rounded-xl border-2 p-2 text-sm font-semibold transition ${
              color === choice.value
                ? 'border-sky-500 bg-sky-500/15'
                : 'border-slate-700 bg-slate-900/40 hover:border-sky-400 hover:bg-slate-700/60'
            }`}
          >
            <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#eeddc0]">
              {choice.value === 'random' ? (
                <Shuffle className="h-5 w-5 text-slate-700" aria-hidden="true" />
              ) : (
                <img
                  src={pieceImage(choice.value, 'king')}
                  alt=""
                  draggable={false}
                  className="h-9 w-9"
                />
              )}
            </span>
            {choice.label}
          </button>
        ))}
      </div>

      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
        Moves per turn
      </h3>
      <div className="mb-1 grid grid-cols-3 gap-2" role="group" aria-label="Moves per turn">
        {MOVES_PER_TURN_CHOICES.map((choice) => (
          <button
            key={choice.value}
            type="button"
            onClick={() => setPerTurn(choice.value)}
            aria-pressed={perTurn === choice.value}
            aria-label={`${choice.label} per turn (${choice.detail})`}
            className={`flex flex-col items-center rounded-xl border-2 px-2 py-1.5 transition ${
              perTurn === choice.value
                ? 'border-sky-500 bg-sky-500/15'
                : 'border-slate-700 bg-slate-900/40 hover:border-sky-400 hover:bg-slate-700/60'
            }`}
          >
            <span className="text-lg font-bold leading-tight">{choice.label}</span>
            <span className="text-xs text-slate-400">{choice.detail}</span>
          </button>
        ))}
      </div>
      <p className="mb-5 text-xs text-slate-400">
        {perTurn === 1
          ? 'Ordinary chess: one move each.'
          : `Each side makes ${perTurn} moves in a row before the other moves. A check ends the turn at once, and the first turn of the game is a single move.`}
      </p>

      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
        Difficulty
      </h3>
      <DifficultyList current={level} onSelect={setLevel} />

      <button
        type="button"
        onClick={start}
        className="mt-5 w-full rounded-lg bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-sky-500"
      >
        Start game
      </button>
      <button type="button" onClick={onClose} className={`mt-2 ${SECONDARY_BUTTON}`}>
        Cancel
      </button>
    </Modal>
  );
};

/**
 * Copies text to the clipboard, reporting whether it worked. The clipboard is
 * unavailable on plain http and in some embedded browsers; the dialogs below
 * also show the text, so it can always be copied by hand.
 */
const copyText = async (text: string): Promise<boolean> => {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
};

const ACTION_BUTTON =
  'flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold transition';

/** A copy button that says so when it has worked. */
const CopyButton = ({ text, label }: { text: string; label: string }) => {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);

  return (
    <button
      type="button"
      onClick={async () => setCopied(await copyText(text))}
      className={`${ACTION_BUTTON} bg-sky-600 text-white hover:bg-sky-500`}
    >
      {copied ? (
        <Check className="h-4 w-4" aria-hidden="true" />
      ) : (
        <Copy className="h-4 w-4" aria-hidden="true" />
      )}
      <span aria-live="polite">{copied ? 'Copied' : label}</span>
    </button>
  );
};

interface ExportDialogProps {
  pgn: string;
  fen: string;
  /** What a downloaded PGN file is called. */
  fileName: string;
  onClose: () => void;
}

/**
 * The game as PGN, to paste into Lichess, Chess.com or any chess program for
 * analysis, and the current position as FEN.
 */
export const ExportDialog = ({ pgn, fen, fileName, onClose }: ExportDialogProps) => {
  const download = () => {
    const url = URL.createObjectURL(new Blob([pgn], { type: 'application/x-chess-pgn' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Modal labelledBy="export-heading" onClose={onClose}>
      <h2 id="export-heading" className="mb-1 text-center text-xl font-bold text-slate-100">
        Export game
      </h2>
      <p className="mb-4 text-center text-sm text-slate-400">
        Paste the PGN into any chess site or program to analyse the game.
      </p>

      <label htmlFor="export-pgn" className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-400">
        PGN
      </label>
      <textarea
        id="export-pgn"
        readOnly
        value={pgn}
        rows={8}
        onFocus={(event) => event.currentTarget.select()}
        className="w-full resize-none rounded-lg border border-slate-700 bg-slate-900 p-2 font-mono text-xs text-slate-200"
      />
      <div className="mt-2 flex gap-2">
        <CopyButton text={pgn} label="Copy PGN" />
        <button
          type="button"
          onClick={download}
          className={`${ACTION_BUTTON} bg-slate-700 text-slate-100 hover:bg-slate-600`}
        >
          <Download className="h-4 w-4" aria-hidden="true" />
          Download
        </button>
      </div>

      <label htmlFor="export-fen" className="mb-1 mt-5 block text-xs font-semibold uppercase tracking-wider text-slate-400">
        Current position (FEN)
      </label>
      <input
        id="export-fen"
        readOnly
        value={fen}
        onFocus={(event) => event.currentTarget.select()}
        className="w-full rounded-lg border border-slate-700 bg-slate-900 p-2 font-mono text-xs text-slate-200"
      />
      <div className="mt-2 flex">
        <CopyButton text={fen} label="Copy FEN" />
      </div>

      <button type="button" onClick={onClose} className={`mt-4 ${SECONDARY_BUTTON}`}>
        Close
      </button>
    </Modal>
  );
};

type SideChoice = PieceColor | 'to-move';

const SIDE_CHOICES: { value: SideChoice; label: string }[] = [
  { value: 'to-move', label: 'Side to move' },
  { value: 'white', label: 'White' },
  { value: 'black', label: 'Black' },
];

interface LoadPositionDialogProps {
  /** Starts the game, or returns what is wrong with the FEN. */
  onLoad: (fen: string, playerColor: PieceColor) => string | null;
  onClose: () => void;
}

/** Starts a new game from any position, given as FEN. */
export const LoadPositionDialog = ({ onLoad, onClose }: LoadPositionDialogProps) => {
  const [fen, setFen] = useState('');
  const [side, setSide] = useState<SideChoice>('to-move');
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    const toMove: PieceColor = fen.trim().split(/\s+/)[1] === 'b' ? 'black' : 'white';
    const problem = onLoad(fen, side === 'to-move' ? toMove : side);
    setError(problem);
  };

  return (
    <Modal labelledBy="load-heading" onClose={onClose}>
      <h2 id="load-heading" className="mb-1 text-center text-xl font-bold text-slate-100">
        Play from a position
      </h2>
      <p className="mb-4 text-center text-sm text-slate-400">
        Paste a FEN to start a new game from it against the bot.
      </p>

      <label htmlFor="load-fen" className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-400">
        FEN
      </label>
      <textarea
        id="load-fen"
        value={fen}
        rows={3}
        autoFocus
        spellCheck={false}
        placeholder="rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1"
        onChange={(event) => {
          setFen(event.target.value);
          setError(null);
        }}
        aria-invalid={error !== null}
        aria-describedby={error ? 'load-error' : undefined}
        className="w-full resize-none rounded-lg border border-slate-700 bg-slate-900 p-2 font-mono text-xs text-slate-200 placeholder:text-slate-600"
      />
      {error && (
        <p id="load-error" role="alert" className="mt-2 text-sm text-rose-300">
          {error}
        </p>
      )}

      <h3 className="mb-2 mt-4 text-xs font-semibold uppercase tracking-wider text-slate-400">
        Play as
      </h3>
      <div className="grid grid-cols-3 gap-2" role="group" aria-label="Play as">
        {SIDE_CHOICES.map((choice) => (
          <button
            key={choice.value}
            type="button"
            onClick={() => setSide(choice.value)}
            aria-pressed={side === choice.value}
            className={`rounded-lg border-2 px-2 py-2 text-sm font-semibold transition ${
              side === choice.value
                ? 'border-sky-500 bg-sky-500/15'
                : 'border-slate-700 bg-slate-900/40 hover:border-sky-400 hover:bg-slate-700/60'
            }`}
          >
            {choice.label}
          </button>
        ))}
      </div>

      <button
        type="button"
        onClick={load}
        disabled={fen.trim() === ''}
        className="mt-5 w-full rounded-lg bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-40"
      >
        Start from this position
      </button>
      <button type="button" onClick={onClose} className={`mt-2 ${SECONDARY_BUTTON}`}>
        Cancel
      </button>
    </Modal>
  );
};
