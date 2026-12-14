/*
 * Puzzles with the remote: the daily Lichess puzzle or a random one.
 * Arrows move a cursor over the board, OK picks up a piece and OK again
 * puts it on a highlighted square. The Magic Remote pointer can click
 * squares too. Plain ES5 for old TVs; chess.js checks the moves.
 */
(function () {
  'use strict';

  var LTV = window.LTV;
  var $ = LTV.$, setText = LTV.setText, setClass = LTV.setClass, el = LTV.el;
  var KEY = LTV.KEY, API = LTV.API;
  var FILES = 'abcdefgh';
  var SIZE = 952;

  // app: { close(), sound(kind) }
  function Puzzle(app) {
    this.app = app;
    this.isOpen = false;
    this.board = null;
    this.root = $('puzzle');
  }

  Puzzle.prototype.ensureBoard = function () {
    if (this.board) return;
    this.board = new LTV.Board($('pboard'), SIZE);
    this.marks = el('div', 'pmarks');
    $('pboard').appendChild(this.marks);
  };

  // kind: 'daily' | 'next'
  Puzzle.prototype.open = function (kind) {
    var self = this;
    this.ensureBoard();
    this.board.forgetPieces();
    this.isOpen = true;
    this.kind = kind;
    setClass(this.root, '');
    setText('ptitle', kind === 'daily' ? 'Daily puzzle' : 'Puzzle');
    this.status('Loading the puzzle…', '');
    this.data = null;
    this.board.clear();
    this.clearMarks();
    LTV.getJson(API + '/api/puzzle/' + (kind === 'daily' ? 'daily' : 'next'), function (err, data) {
      if (!self.isOpen) return;
      if (err || !data || !data.puzzle) return self.status('Could not load a puzzle', 'Press OK to try again');
      self.start(data);
    });
  };

  Puzzle.prototype.close = function () {
    this.isOpen = false;
    setClass(this.root, 'hidden');
    clearTimeout(this.timer);
  };

  Puzzle.prototype.start = function (data) {
    var chess = new window.Chess();
    var sans = (data.game.pgn || '').split(' ');
    var last = null;
    for (var i = 0; i < sans.length; i++) {
      if (!sans[i]) continue;
      var m = chess.move(sans[i], { sloppy: true });
      if (!m) break;
      last = m.from + m.to;
    }
    this.chess = chess;
    this.data = data;
    this.solution = data.puzzle.solution || [];
    this.step = 0;
    this.done = false;
    this.hinted = 0;
    this.color = chess.turn();
    this.selected = null;
    this.lastMove = last;
    this.board.setOrientation(this.color === 'w' ? 'white' : 'black');
    this.cursor = this.firstPieceSquare();
    var p = data.puzzle;
    setText('pmeta', 'Rating ' + p.rating + '   ·   ' + (p.plays || 0).toLocaleString() + ' plays');
    setText('pthemes', (p.themes || []).map(themeName).join('  ·  '));
    this.draw();
    this.status((this.color === 'w' ? 'White' : 'Black') + ' to play', 'Find the best move');
  };

  // "mateIn2" -> "Mate in 2", "advancedPawn" -> "Advanced pawn"
  function themeName(t) {
    var s = t.replace(/([A-Z])/g, ' $1').replace(/(\d+)/, ' $1').toLowerCase();
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  Puzzle.prototype.firstPieceSquare = function () {
    var moves = this.chess.moves({ verbose: true });
    return moves.length ? moves[0].from : 'e4';
  };

  Puzzle.prototype.status = function (title, text) {
    setText('pstatus', title);
    setText('ptext', text);
  };

  // ---------------------------------------------------------------- drawing

  Puzzle.prototype.clearMarks = function () {
    while (this.marks.firstChild) this.marks.removeChild(this.marks.firstChild);
  };

  Puzzle.prototype.mark = function (square, cls) {
    var p = this.board.xy(square);
    var m = el('i', 'pm ' + cls);
    m.style.left = (p.x * SIZE / 8) + 'px';
    m.style.top = (p.y * SIZE / 8) + 'px';
    this.marks.appendChild(m);
  };

  Puzzle.prototype.draw = function () {
    this.board.render(this.chess.fen(), this.lastMove);
    this.clearMarks();
    if (this.selected) {
      this.mark(this.selected, 'sel');
      var targets = this.chess.moves({ square: this.selected, verbose: true });
      for (var i = 0; i < targets.length; i++) this.mark(targets[i].to, targets[i].captured ? 'cap' : 'dot');
    }
    if (this.cursor && !this.done) this.mark(this.cursor, 'cur');
  };

  // ---------------------------------------------------------------- moves

  Puzzle.prototype.pick = function (square) {
    if (!this.data || this.done || this.busy) return;
    var piece = this.chess.get(square);
    if (this.selected) {
      if (square === this.selected) { this.selected = null; return this.draw(); }
      if (piece && piece.color === this.color) { this.selected = square; return this.draw(); }
      return this.tryMove(this.selected, square);
    }
    if (piece && piece.color === this.color) {
      this.selected = square;
      this.draw();
    }
  };

  function sameMove(uci, from, to) {
    return uci && uci.substr(0, 4) === from + to;
  }

  Puzzle.prototype.tryMove = function (from, to) {
    var expected = this.solution[this.step];
    var promo = sameMove(expected, from, to) && expected.length > 4 ? expected.charAt(4) : 'q';
    var m = this.chess.move({ from: from, to: to, promotion: promo });
    this.selected = null;
    if (!m) return this.draw();
    this.lastMove = from + to;
    this.cursor = to;
    // Any move that mates is right, even if it is not the stored one.
    var right = sameMove(expected, from, to) || this.chess.in_checkmate();
    this.app.sound(m.captured ? 'capture' : this.chess.in_check() ? 'check' : 'move');
    this.board.setArrow(null);
    this.draw();
    var self = this;
    if (!right) {
      this.busy = true;
      this.status('Not the move', 'Try something else');
      this.timer = setTimeout(function () {
        self.chess.undo();
        self.lastMove = null;
        self.busy = false;
        self.draw();
      }, 900);
      return;
    }
    this.step++;
    if (this.step >= this.solution.length || this.chess.in_checkmate()) return this.solved();
    this.status('Best move!', 'Keep going');
    this.busy = true;
    this.timer = setTimeout(function () {
      var reply = self.solution[self.step];
      var r = self.chess.move({ from: reply.substr(0, 2), to: reply.substr(2, 2), promotion: reply.charAt(4) || undefined });
      self.busy = false;
      if (!r) return self.solved();
      self.lastMove = r.from + r.to;
      self.step++;
      self.app.sound(r.captured ? 'capture' : 'move');
      self.draw();
      self.status('Your move', 'Find the best continuation');
    }, 600);
  };

  Puzzle.prototype.solved = function () {
    this.done = true;
    this.draw();
    this.app.sound('end');
    this.status(this.hinted ? 'Solved with help' : 'Solved!', 'Press OK for another puzzle');
  };

  // CH +: first a hint (the piece to move), then the whole move.
  Puzzle.prototype.hint = function () {
    if (!this.data || this.done) return;
    var move = this.solution[this.step];
    if (!move) return;
    this.hinted++;
    if (this.hinted === 1) {
      this.cursor = move.substr(0, 2);
      this.draw();
      this.mark(move.substr(0, 2), 'hint');
      this.status('Hint', 'Move this piece');
    } else {
      this.board.setArrow(move);
      this.status('Solution', 'Play the arrow to continue');
    }
  };

  // ---------------------------------------------------------------- input

  Puzzle.prototype.moveCursor = function (dx, dy) {
    var p = this.board.xy(this.cursor || 'e4');
    var x = Math.max(0, Math.min(7, p.x + dx));
    var y = Math.max(0, Math.min(7, p.y + dy));
    var flip = this.board.orientation === 'black';
    this.cursor = FILES.charAt(flip ? 7 - x : x) + (flip ? y + 1 : 8 - y);
    this.draw();
  };

  Puzzle.prototype.key = function (k) {
    if (k === KEY.BACK || k === KEY.ESC || k === KEY.BACKSPACE) {
      this.close();
      this.app.close();
      return true;
    }
    if (!this.data || this.done) {
      if (k === KEY.ENTER) this.open('next');
      return true;
    }
    if (k === KEY.LEFT) this.moveCursor(-1, 0);
    else if (k === KEY.RIGHT) this.moveCursor(1, 0);
    else if (k === KEY.UP) this.moveCursor(0, -1);
    else if (k === KEY.DOWN) this.moveCursor(0, 1);
    else if (k === KEY.ENTER) this.pick(this.cursor);
    else if (k === KEY.CH_UP || k === KEY.GREEN || k === KEY.A) this.hint();
    else if (k === KEY.CH_DOWN) this.open('next');
    else return false;
    return true;
  };

  Puzzle.prototype.click = function (e) {
    if (!this.data || this.done) { this.open('next'); return; }
    var sq = this.board.squareAt(e.clientX, e.clientY);
    if (sq) {
      this.cursor = sq;
      this.pick(sq);
    }
  };

  LTV.Puzzle = Puzzle;
})();
