import { Difficulty } from './types';

export const DIFFICULTIES: { value: Difficulty; label: string; description: string }[] = [
  { value: 'very-easy', label: 'Very Easy', description: 'Random legal moves — for learning the rules' },
  { value: 'easy', label: 'Easy', description: 'Spots captures, but blunders often' },
  { value: 'casual', label: 'Casual', description: 'Sees your reply, but misjudges longer trades' },
  { value: 'medium', label: 'Medium', description: 'Two-ply search with a little randomness' },
  { value: 'hard', label: 'Hard', description: 'Four-ply search; punishes loose pieces' },
  { value: 'very-hard', label: 'Very Hard', description: 'Deep search with quiescence — no free material' },
];

export const difficultyLabel = (difficulty: Difficulty): string =>
  DIFFICULTIES.find((entry) => entry.value === difficulty)?.label ?? 'Difficulty';
