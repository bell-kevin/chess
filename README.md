<a name="readme-top"></a>

# Chess

A chess game against an AI opponent, built with React, TypeScript and Vite.

Play it here: <https://bell-kevin.github.io/chess/>, or at
<https://playchessonline.org/>.

## Rules

The engine implements the full rules of chess:

- **Castling**, both sides, with every restriction: the king and rook must be
  unmoved, the squares between them empty, and the king may not castle out of,
  through, or into check.
- **En passant**, including the case where the capture is illegal because it
  would expose the king along the rank.
- **Promotion** to a queen, rook, bishop or knight — under-promotion is offered
  rather than assumed.
- **Draws**: stalemate, insufficient material, the fifty-move rule and
  threefold repetition.

Move generation is verified against the standard [perft][perft] node counts to
depth 5 from six reference positions, which is what makes the castling and en
passant corner cases trustworthy rather than merely untested.

[perft]: https://www.chessprogramming.org/Perft_Results

## The AI

The bot searches with **negamax and alpha-beta pruning**, driven by iterative
deepening under a wall-clock budget so it always answers promptly:

- **Quiescence search** extends along captures and promotions, so the bot never
  evaluates a position in the middle of a trade and hands you a piece.
- **Principal variation search** gives the expected best move the full window
  and proves every other move no better with a far cheaper zero-width search.
- **A transposition table**, keyed on an incrementally updated Zobrist hash,
  remembers what each position was worth so iterative deepening and
  transpositions never search it twice.
- **Move ordering** puts the table's best move first, then captures by
  most-valuable-victim / least-valuable-attacker, then killer moves, then quiet
  moves by history, which is what makes the pruning effective.
- **No wasted thinking**: each extra ply costs several times all the shallower
  ones together, so the bot answers as soon as the next ply could no longer
  finish within its time budget instead of starting one it would throw away.
- **Evaluation** combines material, piece-square tables (with a separate king
  table for the endgame), the bishop pair, and doubled, isolated and passed
  pawns. Against a bare king it also rewards driving that king to the edge and
  bringing its own king up, which is how it finishes off king and queen or king
  and rook against a lone king instead of wandering until the game is drawn.
- **Repetition**: the bot is sent the positions the game has already been
  through since the last capture or pawn move, and scores any move back into
  one as a draw. So it never repeats its way out of a won game, and it will
  take a repetition when it is the one losing.
- **Mate scores** fold in the distance to mate, so the bot prefers the quickest
  win and the most stubborn defence.
- **An opening book** of mainstream lines (the Ruy Lopez, Italian, Sicilians,
  French, Caro-Kann, Queen's Gambit, King's Indian, English and more) means
  every level but Very Easy opens like a chess player, and varies its openings,
  instead of searching its way to whatever first move scores well at a shallow
  depth.
- **Selective search**, on Very Hard and in win mode: check extensions follow a
  run of checks to its end, null-move pruning skips positions so good for one
  side that the other would never allow them, and late move reductions search
  the moves ordering ranked last a little shallower. Together they take the
  search several plies deeper in the same time. Null moves are left out of
  endings where having to move can be a disadvantage (zugzwang), such as king
  and rook against king.

The search runs in a **Web Worker**, so even the deepest setting never freezes
the board — which matters most on a phone.

### Difficulty levels

| Level | Behaviour |
| --- | --- |
| Very Easy | Random legal moves — for learning how the pieces move |
| Easy | One-ply search, picks loosely among reasonable moves and blunders often |
| Casual | Two-ply search without quiescence — sees the reply to its own move, but not the trade that follows |
| Medium | Two-ply search with quiescence and a little randomness |
| Hard | Four-ply search; punishes hanging pieces |
| Very Hard | Searches as deep as two seconds allow, usually seven to nine plies, with selective search; will not give away material |

## Win mode

Win mode turns the engine on your own position and tells you what to play. It
is off by default; the switch sits at the top of the side panel.

While it is on, every one of your turns is searched **at full strength,
whatever difficulty the game is set to** — the point of a hint is that it is
the best move on the board, not the move a beginner-level opponent would find.
The recommendation is shown three ways at once, so it lands whether or not you
read notation:

- an **arrow on the board**, from the piece to the square it should go to,
- the move in **algebraic notation**, and the same move **in words** ("move
  your knight from g1 to f3, taking the bishop"),
- what it is **worth** — a forced mate is counted in moves, anything else is
  scored in pawns, along with the line the engine expects to follow.

It says so plainly when a position is not winning: a mode that called every
move a winning one would only be lying about the game you are in.

Each hint gets **twice Very Hard's thinking time**, up to four seconds, and
usually settles in two or three. The hint and the bot run the same search, so
the extra time is what lets win mode outplay even the strongest level: following
its moves won about two thirds of the points in test games against Very Hard.

The hint search runs on a **worker of its own**, separate from the one the
opponent thinks on, so asking for hints never delays the bot's own replies. A
hint you have already moved past is abandoned outright rather than left running
on a board nobody is looking at.

## Playing

Start a game as White, Black or a random side, at any of the six levels; the
difficulty can also be changed mid-game. Move by clicking a piece and then its
square, or by dragging it, with a mouse or a finger. The board turns round
when you play Black, and Undo takes back your last move and the bot's reply.

- **Your game is saved** in the browser as you play, so a refresh or a closed
  tab picks up where you left off.
- **Export PGN** gives the game in the standard format, to paste into Lichess,
  Chess.com or any chess program for analysis, along with the current position
  as FEN.
- **Load FEN** starts a game from any position, as either side.
- **Multi-move games**: pick 2 or 3 under "Moves per turn" when starting a new
  game, and each side makes that many moves in a row before the other moves.
  The rules follow Marseillais chess: the game's first turn is a single move,
  a check ends the turn at once, and a pawn's double step can only be taken en
  passant if it was the last move of its turn. The status line shows which
  move of the turn you are on, and Undo takes back one move at a time. The bot
  and win mode work out each move of a turn in turn, and at 1 move per turn
  everything plays exactly as before.
- **Install it** from the browser's menu (Install, or Add to Home Screen on a
  phone) and it runs as an app. Once opened it works offline.

The board is keyboard accessible: it is a single tab stop, the arrow keys move
between squares, and Enter selects or plays. It is marked up as a grid of rows
and cells, and every square carries a label for screen readers. The layout
adapts to portrait phones, landscape phones, tablets and desktop.

## Development

```sh
npm install
npm run dev        # start the dev server
npm test           # rules, perft and bot tests
npm run typecheck
npm run lint
npm run build
```

## Credits

The pieces are the cburnett set by Colin M. L. Burnett, as used on Lichess,
taken from the [chessground](https://github.com/lichess-org/chessground)
package under GPL-3.0-or-later. See
[`src/assets/pieces/README.md`](src/assets/pieces/README.md).

## Deployment

Every pull request is checked by
[`.github/workflows/ci.yml`](.github/workflows/ci.yml), which runs lint,
`typecheck`, the test suite and the build. Dependabot sends grouped weekly
dependency updates ([`.github/dependabot.yml`](.github/dependabot.yml)), which
go through the same checks.

Every push to `main` builds the app and publishes it to GitHub Pages via
[`.github/workflows/deploy.yml`](.github/workflows/deploy.yml), which gates the
deploy on `typecheck` and the test suite. The site then updates on its own; no
`gh-pages` branch is involved. A fork needs **Settings → Pages → Build and
deployment** set to **GitHub Actions** once before its first deploy.

The build also writes `sw.js`, the service worker that caches every file for
offline play; a small plugin in [`vite.config.ts`](vite.config.ts) generates it
from the build's own file list, so there is nothing to keep in sync by hand.

The Vite build uses `base: './'`, so the same `dist/` works whether it is served
from the project path (`/chess/`), a domain root, or a custom domain. To serve
it from a custom domain, point the DNS at GitHub Pages and set the domain under
**Settings → Pages**.

<p align="left"><a href="#readme-top">back to top</a></p>
