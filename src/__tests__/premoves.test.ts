import { describe, expect, it } from 'vitest';
import { ChessGame } from '../ChessGame';
import {
  canPremove,
  playNextPremove,
  Premove,
  premoveDestinations,
  projectPremoves,
} from '../premoves';
import { getSquareName, parseSquareName } from '../utils';

const sq = (name: string) => parseSquareName(name)!;
const pm = (text: string): Premove => ({ from: sq(text.slice(0, 2)), to: sq(text.slice(2, 4)) });
const names = (game: ChessGame, from: string, premoves: Premove[] = []) =>
  premoveDestinations(projectPremoves(game.getGameState().board, premoves), sq(from))
    .map(getSquareName)
    .sort();
const play = (game: ChessGame, ...moves: string[]) => {
  for (const move of moves) expect(game.makeMove(sq(move.slice(0, 2)), sq(move.slice(2, 4))), move).not.toBeNull();
  return game;
};

describe('premoves', () => {
  it('lets a pawn premove a capture onto an empty square', () => {
    const game = play(new ChessGame(), 'e2e4');
    // Black to move; White queues from e4.
    expect(names(game, 'e4')).toEqual(['d5', 'e5', 'f5']);
  });

  it('lets a slider premove past an enemy piece but not its own', () => {
    // White rook on a1, own pawn on a4, black knight on d1.
    const game = new ChessGame('4k3/8/8/8/P7/8/8/R2nK3 b - - 0 1');
    expect(names(game, 'a1')).toEqual(['a2', 'a3', 'b1', 'c1', 'd1']);
  });

  it('offers castling while king and rook are unmoved', () => {
    const game = new ChessGame('4k3/8/8/8/8/8/8/R3K2R b KQ - 0 1');
    expect(names(game, 'e1')).toContain('g1');
    expect(names(game, 'e1')).toContain('c1');
  });

  it('plans each premove on the board the earlier ones leave', () => {
    const game = new ChessGame();
    play(game, 'e2e4');
    const queue = [pm('g1f3')];
    expect(names(game, 'f1', queue)).toContain('c4');
    const board = projectPremoves(game.getGameState().board, [pm('g1f3'), pm('f1c4'), pm('e1g1')]);
    expect(board[7][6]?.type).toBe('king');
    expect(board[7][5]?.type).toBe('rook');
    expect(board[7][7]).toBeNull();
    expect(canPremove(board, sq('d2'), sq('d4'))).toBe(true);
  });

  it('turns a pawn premoved to the last rank into a queen', () => {
    const game = new ChessGame('4k3/P7/8/8/8/8/8/4K3 b - - 0 1');
    const board = projectPremoves(game.getGameState().board, [pm('a7a8')]);
    expect(board[0][0]?.type).toBe('queen');
  });

  it('plays the queue one move per turn as the bot replies', () => {
    const game = play(new ChessGame(), 'e2e4');
    let queue = [pm('g1f3'), pm('f1c4')];
    play(game, 'e7e5');
    queue = playNextPremove(game, queue, 'white');
    expect(game.getMoveHistory().slice(-1)[0]?.san).toBe('Nf3');
    expect(queue).toHaveLength(1);
    play(game, 'b8c6');
    queue = playNextPremove(game, queue, 'white');
    expect(game.getMoveHistory().slice(-1)[0]?.san).toBe('Bc4');
    expect(queue).toEqual([]);
  });

  it('drops the whole queue when the next premove is no longer legal', () => {
    const game = play(new ChessGame(), 'e2e4');
    // White plans exd5 and Qxd5, but Black plays ...e5 instead of ...d5.
    const queue = [pm('e4d5'), pm('d1d5')];
    play(game, 'e7e5');
    const before = game.toFEN();
    expect(playNextPremove(game, queue, 'white')).toEqual([]);
    expect(game.toFEN()).toBe(before);
  });

  it('promotes to a queen when the premove is played', () => {
    const game = new ChessGame('4k3/P7/8/8/8/8/8/4K3 b - - 0 1');
    play(game, 'e8d7');
    playNextPremove(game, [pm('a7a8')], 'white');
    expect(game.getMoveHistory().slice(-1)[0]?.san).toBe('a8=Q');
  });

  it('never plays a premove out of turn', () => {
    const game = play(new ChessGame(), 'e2e4');
    expect(playNextPremove(game, [pm('g1f3')], 'white')).toEqual([]);
    expect(game.getCurrentPlayer()).toBe('black');
  });
});
