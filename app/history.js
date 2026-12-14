/*
 * The moves of the game being watched: loading them, the move list on the
 * watch screen and the evaluation graph. Uses chess.js (lib/chess.js) for
 * the rules. Plain ES5 for old TVs.
 */
(function () {
  'use strict';

  var LTV = window.LTV;
  var API = LTV.API;
  var START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  var SVG_NS = 'http://www.w3.org/2000/svg';

  // Position key that ignores move counters and en-passant details, which
  // differ between sources for the same position.
  function boardKey(fen) {
    var p = (fen || '').split(' ');
    return p[0] + ' ' + (p[1] || 'w');
  }
  LTV.boardKey = boardKey;

  function fullmoveOf(fen) {
    return parseInt((fen || '').split(' ')[5], 10) || 1;
  }

  // ---------------------------------------------------------------- history

  // plies[i] = { san, uci, fen (after the move), color 'w'|'b', moveNo,
  //              clock (seconds left after the move, or null) }
  function GameHistory() {
    this.version = 0;
    this.reset(null);
  }

  GameHistory.prototype.reset = function (gameId) {
    this.gameId = gameId;
    this.startFen = START;
    this.plies = [];
    this.opening = '';
    this.increment = 0;       // seconds added per move, for the time chart
    this.chess = null;
    this.ok = false;          // true once moves are loaded and can be extended
    this.version++;
  };

  GameHistory.prototype.length = function () { return this.plies.length; };

  GameHistory.prototype.lastFen = function () {
    return this.plies.length ? this.plies[this.plies.length - 1].fen : this.startFen;
  };

  // Position after ply i; i = -1 is the starting position.
  GameHistory.prototype.fenAt = function (i) {
    return i < 0 ? this.startFen : this.plies[i].fen;
  };

  // Ply whose position matches fen, searching from the end; -1 is the
  // start, null when the position is not in the game.
  GameHistory.prototype.indexOf = function (fen) {
    var k = boardKey(fen);
    for (var i = this.plies.length - 1; i >= 0; i--) if (boardKey(this.plies[i].fen) === k) return i;
    return boardKey(this.startFen) === k ? -1 : null;
  };

  GameHistory.prototype.add = function (move, clock) {
    var before = this.lastFen();
    this.plies.push({
      san: move.san,
      uci: move.from + move.to + (move.promotion || ''),
      fen: this.chess.fen(),
      color: move.color,
      moveNo: fullmoveOf(before),
      clock: clock === undefined ? null : clock
    });
  };

  // Load from a list of SAN moves. Returns true when it worked.
  // clocks: seconds left after each move (optional, same order as sans).
  GameHistory.prototype.loadSan = function (startFen, sans, opening, clocks) {
    if (!window.Chess) return false;
    var c = new window.Chess(startFen || START);
    this.startFen = c.fen();
    this.plies = [];
    this.chess = c;
    this.opening = opening || '';
    for (var i = 0; i < sans.length; i++) {
      if (!sans[i]) continue;
      var m = c.move(sans[i], { sloppy: true });
      if (!m) break;
      this.add(m, clocks ? clocks[i] : null);
    }
    this.ok = true;
    this.version++;
    return true;
  };

  GameHistory.prototype.loadPgn = function (pgn) {
    if (!window.Chess) return false;
    var reader = new window.Chess();
    if (!reader.load_pgn(pgn, { sloppy: true })) return false;
    var headers = reader.header();
    var sans = reader.history();
    var opening = headers.Opening || '';
    if (headers.ECO && opening) opening = headers.ECO + '  ' + opening;
    // Clock comments like {[%clk 1:23:45]}, one per move.
    var clocks = [];
    var re = /\[%clk (\d+):(\d+):(\d+(?:\.\d+)?)\]/g;
    var m;
    while ((m = re.exec(pgn)) !== null) clocks.push(+m[1] * 3600 + +m[2] * 60 + parseFloat(m[3]));
    return this.loadSan(headers.FEN || START, sans, opening, clocks.length === sans.length ? clocks : null);
  };

  // Lichess writes castling as king-takes-rook (e1h1); chess.js wants e1g1.
  function normaliseUci(chess, uci) {
    var from = uci.substr(0, 2);
    var to = uci.substr(2, 2);
    var piece = chess.get(from);
    var target = chess.get(to);
    if (piece && piece.type === 'k' && target && target.type === 'r' && target.color === piece.color) {
      to = (to.charAt(0) > from.charAt(0) ? 'g' : 'c') + from.charAt(1);
    }
    return { from: from, to: to, promotion: uci.charAt(4) || undefined };
  }

  // Add a move given in UCI at the end. Returns the new ply or null.
  // clock: seconds left for the side that moved, when known.
  GameHistory.prototype.appendUci = function (uci, clock) {
    if (!this.ok || !this.chess || !uci) return null;
    var m = this.chess.move(normaliseUci(this.chess, uci));
    if (!m) return null;
    this.add(m, clock);
    this.version++;
    return this.plies[this.plies.length - 1];
  };

  LTV.GameHistory = GameHistory;

  // ---------------------------------------------------------------- loaders

  // done(err, { startFen, sans, opening, variant, clocks, increment })
  LTV.fetchTvMoves = function (gameId, done) {
    LTV.getJson(API + '/game/export/' + gameId + '?moves=true&clocks=true&evals=false&opening=true',
      function (err, data) {
        if (err || !data) return done(err || new Error('no data'));
        var opening = data.opening ? (data.opening.eco ? data.opening.eco + '  ' : '') + data.opening.name : '';
        done(null, {
          startFen: data.initialFen || START,
          sans: data.moves ? data.moves.split(' ') : [],
          opening: opening,
          variant: data.variant || 'standard',
          clocks: data.clocks ? data.clocks.map(function (cs) { return cs / 100; }) : null,
          increment: data.clock ? data.clock.increment : 0
        });
      });
  };

  // done(err, pgnText)
  LTV.fetchBroadcastPgn = function (roundId, gameId, done) {
    var xhr = new XMLHttpRequest();
    xhr.open('GET', API + '/api/study/' + roundId + '/' + gameId +
      '.pgn?clocks=true&comments=true&variations=false', true);
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4) return;
      if (xhr.status !== 200) return done(new Error('HTTP ' + xhr.status));
      done(null, xhr.responseText);
    };
    xhr.send();
  };

  // ---------------------------------------------------------------- move list

  function MoveList(box, openingEl) {
    this.box = box;
    this.openingEl = openingEl;
    this.version = -1;
    this.spans = [];
    this.current = null;
  }

  // at: index of the ply shown on the board (-1 = start)
  MoveList.prototype.render = function (history, at, available) {
    LTV.setText(this.openingEl, available ? history.opening : '');
    if (history.version !== this.version) {
      this.version = history.version;
      this.build(history, available);
      this.current = null;
    }
    if (this.current === at) return;
    if (this.current !== null && this.spans[this.current]) {
      this.spans[this.current].className = 'mv';
    }
    this.current = at;
    var span = this.spans[at];
    if (span) {
      span.className = 'mv now';
      // Keep the current move in view.
      var top = span.offsetTop;     // the list is the span's offset parent
      var h = this.box.clientHeight;
      if (top < this.box.scrollTop || top > this.box.scrollTop + h - 40) {
        this.box.scrollTop = Math.max(0, top - h / 2);
      }
    }
  };

  MoveList.prototype.build = function (history, available) {
    var box = this.box;
    while (box.firstChild) box.removeChild(box.firstChild);
    this.spans = [];
    if (!available) return;
    var frag = document.createDocumentFragment();
    for (var i = 0; i < history.plies.length; i++) {
      var p = history.plies[i];
      if (p.color === 'w') frag.appendChild(LTV.el('span', 'mn', p.moveNo + '.'));
      else if (i === 0) frag.appendChild(LTV.el('span', 'mn', p.moveNo + '…'));
      var s = LTV.el('span', 'mv', p.san);
      frag.appendChild(s);
      this.spans.push(s);
    }
    box.appendChild(frag);
    box.scrollTop = box.scrollHeight;
  };

  LTV.MoveList = MoveList;

  // ---------------------------------------------------------------- eval graph

  // White's share (-1..1) per position, keyed by boardKey.
  function EvalGraph(svg, width, height) {
    this.svg = svg;
    this.w = width;
    this.h = height;
    svg.setAttribute('viewBox', '0 0 ' + width + ' ' + height);
    this.area = add(svg, 'path', 'g-area');
    this.line = add(svg, 'path', 'g-line');
    this.mid = add(svg, 'line', 'g-mid');
    this.mid.setAttribute('x1', 0);
    this.mid.setAttribute('x2', width);
    this.mid.setAttribute('y1', height / 2);
    this.mid.setAttribute('y2', height / 2);
    this.cursor = add(svg, 'line', 'g-cursor');
    this.cursor.setAttribute('y1', 0);
    this.cursor.setAttribute('y2', height);
  }

  function add(svg, tag, cls) {
    var e = document.createElementNS(SVG_NS, tag);
    e.setAttribute('class', cls);
    svg.appendChild(e);
    return e;
  }

  // evals: { boardKey: share }; at: ply shown (-1 = start)
  EvalGraph.prototype.render = function (history, evals, at) {
    var n = history.plies.length + 1;     // positions, including the start
    var w = this.w, h = this.h;
    var step = n > 1 ? w / (n - 1) : w;
    var pts = [];
    for (var i = 0; i < n; i++) {
      var v = evals[boardKey(history.fenAt(i - 1))];
      if (v === undefined) continue;
      var x = n > 1 ? i * step : w / 2;
      var y = h / 2 - v * (h / 2 - 2);
      pts.push(x.toFixed(1) + ',' + y.toFixed(1));
    }
    if (pts.length) {
      var first = pts[0].split(',')[0];
      var last = pts[pts.length - 1].split(',')[0];
      this.line.setAttribute('d', 'M' + pts.join(' L'));
      this.area.setAttribute('d', 'M' + first + ',' + h + ' L' + pts.join(' L') + ' L' + last + ',' + h + ' Z');
    } else {
      this.line.setAttribute('d', '');
      this.area.setAttribute('d', '');
    }
    var cx = n > 1 ? (at + 1) * step : w / 2;
    this.cursor.setAttribute('x1', cx.toFixed(1));
    this.cursor.setAttribute('x2', cx.toFixed(1));
  };

  // Positions without an evaluation, nearest to `at` first.
  EvalGraph.missing = function (history, evals, at) {
    var out = [];
    var n = history.plies.length + 1;
    for (var d = 0; d < n; d++) {
      var a = at + 1 - d, b = at + 1 + d;
      if (a >= 0 && a < n && evals[boardKey(history.fenAt(a - 1))] === undefined) out.push(history.fenAt(a - 1));
      if (d && b < n && evals[boardKey(history.fenAt(b - 1))] === undefined) out.push(history.fenAt(b - 1));
      if (out.length > 4) break;
    }
    return out;
  };

  LTV.EvalGraph = EvalGraph;

  // ---------------------------------------------------------------- time chart

  // Seconds each move took: the clock before minus the clock after, plus
  // the increment. White's moves are drawn up, Black's down.
  function TimeChart(svg, width, height) {
    this.svg = svg;
    this.w = width;
    this.h = height;
    svg.setAttribute('viewBox', '0 0 ' + width + ' ' + height);
    this.white = add(svg, 'path', 't-white');
    this.black = add(svg, 'path', 't-black');
    this.cursor = add(svg, 'line', 't-cursor');
    this.cursor.setAttribute('y1', 0);
    this.cursor.setAttribute('y2', height);
  }

  TimeChart.spent = function (history) {
    var out = [];
    var plies = history.plies;
    for (var i = 0; i < plies.length; i++) {
      var prev = i >= 2 ? plies[i - 2].clock : null;
      var cur = plies[i].clock;
      out.push(prev === null || cur === null ? null : Math.max(0, prev - cur + (history.increment || 0)));
    }
    return out;
  };

  // Returns false when there are no clock times to show.
  TimeChart.prototype.render = function (history, at) {
    var spent = TimeChart.spent(history);
    var max = 0;
    for (var i = 0; i < spent.length; i++) if (spent[i] !== null && spent[i] > max) max = spent[i];
    if (!max) return false;
    var n = spent.length;
    var w = this.w / Math.max(n, 20);
    var half = this.h / 2;
    var up = '', down = '';
    for (var k = 0; k < n; k++) {
      if (spent[k] === null) continue;
      // Square root keeps short moves visible next to a long think.
      var len = Math.max(1, Math.sqrt(spent[k] / max) * (half - 1));
      var x = (k * w).toFixed(1);
      var bw = Math.max(1, w - 1).toFixed(1);
      if (history.plies[k].color === 'w') up += 'M' + x + ' ' + (half - len).toFixed(1) + 'h' + bw + 'v' + len.toFixed(1) + 'h-' + bw + 'z';
      else down += 'M' + x + ' ' + half + 'h' + bw + 'v' + len.toFixed(1) + 'h-' + bw + 'z';
    }
    this.white.setAttribute('d', up);
    this.black.setAttribute('d', down);
    var cx = ((at + 0.5) * w).toFixed(1);
    this.cursor.setAttribute('x1', cx);
    this.cursor.setAttribute('x2', cx);
    return true;
  };

  LTV.TimeChart = TimeChart;
})();
