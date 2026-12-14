# Lichess TV for LG webOS

Watch chess on an LG TV:

- **Lichess TV**: all 16 TV channels (Top Rated, Bullet, Blitz, Rapid,
  Classical, Chess960 and the variants), live.
- **Broadcasts**: official over-the-board tournaments that Lichess relays,
  with every game of the current round, live clocks and results.
- **Analysis**: an evaluation bar, up to three lines with arrows and an
  evaluation graph. Deep results stored on Lichess (cloud analysis) show
  instantly; otherwise Stockfish 19 Lite computes them on the TV itself.
- **Move list and replay**: the opening name and every move, with ◀ ▶ to
  step back through the game.
- **4 boards at once**, **auto-rotate** between live boards, **favourite
  players** and **move sounds**.

It uses only the public Lichess API, so no account or token is needed.

## Screens

**Watch** — one big board with players, clocks, analysis, the evaluation
graph, the opening and the move list. ◀ ▶ replays the game; an amber banner
shows while you are not on the live position. Under the moves, a time chart
shows how long each move took (white bars up, black bars down).

**Second board** (Settings → Second board) — a small live board in place of
the move list: either the game you watched before this one, or a live game
of one of your favourite players.

**Live alerts** — while you watch a broadcast, the other boards of the round
are evaluated in the background (Lichess cloud first, then a quick
Stockfish search when the TV is free). A big swing in the evaluation or a
finished game shows a card at the bottom; OK while it shows jumps there.

**Puzzles** — the daily Lichess puzzle or random ones, played with the
remote: arrows move a cursor, OK picks a piece and then its square. CH +
shows a hint, again for the answer; CH − loads another puzzle. The Magic
Remote pointer can click squares.

**4 boards** (▼ on the watch screen) — four games at once: four boards of
the round, or four TV channels. CH ± shows the next four.

**Browse** — the home screen the app opens on (also OK on the remote
during a game). Five tabs:

- **TV**: a grid of all 16 Lichess TV channels with live mini boards.
- **Broadcasts**: live and upcoming tournaments. Opening one shows its page,
  like on lichess.org: group tabs (Group A, Group B…), a round picker and a
  grid of every board with players, ratings, clocks and results.
  A Boards / Players switch shows the standings: rank, rating, rating
  change, performance, games and points. While you watch a game, each
  player's points and rank show under their name.
  In Players, ▶ marks a player as a favourite (★). Your favourites' live
  games show at the top of Broadcasts under "Your players".
  OK on a player opens their card: photo, FIDE ratings, birth year,
  federation, rank, points, performance and their games in the event (OK on
  a game watches it).
- **You**: sign in to Lichess with a QR code (see below), then see your own
  live game and the live games of the people you follow. OK watches one.
- **Puzzles**: daily puzzle or a random puzzle.
- **Settings**:
  - Analysis: on/off, 1–3 lines, when Stockfish stops (depth 16–40,
    5 s – 1 min, or never), Lichess cloud analysis.
  - Watching: live alerts, second board, time chart, move sounds and
    auto-rotate (off, 30 s, 1, 2 or 5 min).
  - Look: board colours (brown, blue, green, grey, purple, coral), piece
    set (11 Lichess sets) and large text.

### Signing in

A TV app has no web page for Lichess to return to after you approve, so a
small helper on the Mac does that part:

1. On the Mac: `npm run signin`
2. On the TV: Browse → You. Scan the QR code with a phone on the same Wi-Fi.
3. Approve on lichess.org. The TV signs in by itself a few seconds later and
   the helper stops.

Only the "read who you follow" permission is asked for. The token stays on
the TV; "Sign out" on the You tab forgets it. The Mac's address is written
into the app when it is built (`npm run deploy`), so rebuild if the Mac's
address on the network changes.

## Remote control

On the watch screen:

| Button                        | Action                                    |
| ----------------------------- | ----------------------------------------- |
| ◀ / ▶                         | Step back / forward through the moves     |
| CH − / CH +                   | Previous / next channel, or board         |
| ▲ or green button             | Analysis on / off                         |
| ▼                             | 4 boards at once                          |
| OK                            | Open Browse                               |
| Red / yellow / blue button    | Browse: TV / Broadcasts / Settings        |
| 1 – 9                         | Jump to TV channel 1 – 9                  |
| OK while an alert shows       | Watch that board                          |
| Back                          | Back to live (in a replay), else Browse   |

In the 4-board view: arrows pick a board (past the edge: the next four),
CH ± shows the next or previous four, OK watches the board, Back returns.

In Browse:

| Button              | Action                                                  |
| ------------------- | ------------------------------------------------------- |
| ▲ ▼ ◀ ▶             | Move between tabs, groups, rounds and boards            |
| OK                  | Open a tournament, pick a group or round, watch a board |
| OK in Players       | Open the player's card                                  |
| ◀ / ▶ in Settings   | Change the value                                        |
| ▶ in Players        | Mark or unmark a favourite player                       |
| CH + / CH −         | Jump two rows                                           |
| Back                | Tournament → list; over a game → the game; home → exit  |

The Magic Remote pointer works too: click any card, chip or row.

In a desktop browser, the keys T, B and S stand in for the red, yellow and
blue buttons, and A for green.

### About the analysis

- For positions Lichess has already analysed deeply (openings, popular
  broadcast positions), the app shows that stored "Lichess cloud" result
  at once, often at depth 40 or more, and the TV's processor stays idle.
  It is only used when it is at least as deep as your "Stop at" setting.
- Otherwise it runs Stockfish 19 Lite (single-threaded WebAssembly, about
  1.8 MB) on the TV, showing up to three lines with arrows for each.
- The evaluation graph fills in as positions are evaluated. When Stockfish
  has finished with the current position it evaluates earlier moves at
  depth 12 in the background.
- If the TV's browser cannot run WebAssembly, the app switches to the asm.js
  build after about 30 seconds. That build is much slower.
- TV channels for variants (Crazyhouse, Atomic and so on) show no analysis,
  because standard Stockfish does not play them. Chess960 works.
- More lines and deeper limits use more of the TV's processor.

## Try it on your Mac first

```bash
npm start
```

Then open http://localhost:8080 in a browser. The arrow keys, Enter and Esc
work like the remote.

## Try it in the webOS TV Simulator

With LG's webOS TV 26 Simulator in `/Applications` and the CLI installed
(`npm install -g @webos-tools/cli`):

```bash
npm run simulator
```

Quit the simulator first if it is already open: a running simulator ignores
new apps sent this way.

## Install it on the TV

### 1. One-time setup on the TV

1. Create a free account at https://webostv.developer.lge.com (Sign in, then
   create an LG account).
2. On the TV, open the **LG Content Store**, search for **Developer Mode** and
   install it.
3. Open **Developer Mode**, sign in with that account, turn on
   **Dev Mode Status** and let the TV restart.
4. Open **Developer Mode** again and turn on **Key Server**. Note the
   **IP address** and **passphrase** it shows.

Developer Mode runs out after a while (about 1,000 hours on recent TVs,
50 on older ones), and an expired session removes developer-installed apps.
Press **Extend** in the Developer Mode app, or let the Mac do it for you:

```bash
npm run keepalive:install
```

This adds a background job that renews the session at login and every
6 hours while the TV is on (log: `~/Library/Logs/lichesstv-devmode.log`).
`npm run keepalive` renews once; `npm run keepalive:remove` removes the job.

### 2. One-time setup on the Mac

The Mac and the TV must be on the same network.

```bash
npm install -g @webos-tools/cli
```

```bash
ares-setup-device --add tv --info "host=TV_IP_ADDRESS" --info "port=9922" --info "username=prisoner"
```

Replace `TV_IP_ADDRESS` with the IP the Developer Mode app showed. Then fetch
the TV's key (Key Server must be on) and enter the passphrase when asked:

```bash
ares-novacom --device tv --getkey
```

If the key was saved without the passphrase, add it to the device entry
(replace `PASSPHRASE` with the one the Developer Mode app shows):

```bash
ares-setup-device --modify tv --info "passphrase=PASSPHRASE"
```

Check the connection:

```bash
ares-device --device tv --system-info
```

### 3. Build, install and open

```bash
npm run deploy
```

This packages `app/` into `dist/com.lichesstv.app_1.0.0_all.ipk`, installs it
and opens it. "Lichess TV" then also shows in the TV's app list.

To remove it: `ares-install -d tv --remove com.lichesstv.app`.

## Project layout

- `app/` the webOS app:
  - `appinfo.json` manifest, `index.html`, `style.css`, icons
  - `util.js` shared constants and helpers
  - `app.js` watch screen: TV feed, broadcast game, replay, analysis
    (cloud and Stockfish), auto-rotate, remote
  - `browse.js` Browse screen: TV grid, tournaments, rounds, boards,
    players, favourites, settings
  - `history.js` move list, opening, replay data and evaluation graph
  - `quad.js` the 4-board view
  - `pip.js` the second board
  - `puzzle.js` puzzles with the remote
  - `config.js` the sign-in helper's address (written at build time)
  - `lib/qrcode.js` [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator)
    1.4.4 (MIT)
  - `sound.js` move sounds (Web Audio, no sound files)
  - `lib/chess.js` [chess.js](https://github.com/jhlywa/chess.js) 0.13.4
    for the rules (BSD-2-Clause, see `lib/chess.LICENSE`)
  - `board.js` board drawing, mini boards, arrows and move notation
  - `engine.js` Stockfish worker wrapper
  - `engine/` Stockfish 19 Lite builds from the
    [stockfish npm package](https://www.npmjs.com/package/stockfish) 19.0.2
    (GPLv3, see `engine/COPYING.txt`)
- `tools/serve.js` local test server
- `tools/make-icons.js` regenerates the icons (`npm run icons`)
- `tools/signin.js` the sign-in helper (`npm run signin`);
  `tools/write-config.js` writes `app/config.js`
- `tools/devmode-keepalive.sh`, `tools/install-keepalive.sh` keep the TV's
  Developer Mode session alive

The code is plain ES5 with `XMLHttpRequest` streaming so the TV and broadcast
parts run on older LG TVs as well as current ones. Broadcasts refresh every
7 seconds. Piece images load from the
Lichess CDN, so the TV needs internet access, which it already
needs for the games.
