import bB from './assets/pieces/bB.svg';
import bK from './assets/pieces/bK.svg';
import bN from './assets/pieces/bN.svg';
import bP from './assets/pieces/bP.svg';
import bQ from './assets/pieces/bQ.svg';
import bR from './assets/pieces/bR.svg';
import wB from './assets/pieces/wB.svg';
import wK from './assets/pieces/wK.svg';
import wN from './assets/pieces/wN.svg';
import wP from './assets/pieces/wP.svg';
import wQ from './assets/pieces/wQ.svg';
import wR from './assets/pieces/wR.svg';
import { PieceColor, PieceType } from './types';

/**
 * The piece artwork, as image URLs. Each file is well under Vite's inlining
 * limit, so the build embeds them as data URIs: no extra requests, and nothing
 * to fetch when the app is offline.
 *
 * Drawn pieces rather than the Unicode chess symbols, which every operating
 * system renders from a different font, at a different weight, and on Windows
 * sometimes from a colour emoji font that ignores the piece's colour.
 */
const IMAGES: Record<PieceColor, Record<PieceType, string>> = {
  white: { king: wK, queen: wQ, rook: wR, bishop: wB, knight: wN, pawn: wP },
  black: { king: bK, queen: bQ, rook: bR, bishop: bB, knight: bN, pawn: bP },
};

export const pieceImage = (color: PieceColor, type: PieceType): string =>
  IMAGES[color][type];
