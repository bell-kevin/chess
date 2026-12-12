import { ReactNode, useEffect, useState } from 'react';
import { Shuffle } from 'lucide-react';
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

interface NewGameDialogProps {
  playerColor: PieceColor;
  difficulty: Difficulty;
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
  onStart,
  onClose,
  random = Math.random,
}: NewGameDialogProps) => {
  const [color, setColor] = useState<ColorChoice>(playerColor);
  const [level, setLevel] = useState<Difficulty>(difficulty);

  const start = () => {
    const chosen: PieceColor =
      color === 'random' ? (random() < 0.5 ? 'white' : 'black') : color;
    onStart({ playerColor: chosen, difficulty: level });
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
