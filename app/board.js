/*
 * Board rendering and small chess helpers (FEN parsing, applying UCI moves,
 * turning an engine line into readable notation). Plain ES5 for old TVs.
 */
(function () {
  'use strict';

  var LTV = window.LTV = window.LTV || {};
  var FILES = 'abcdefgh';
  // Piece images come from the Lichess CDN; the set can be changed in Settings.
  function pieceUrl() {
    return 'https://lichess1.org/assets/piece/' + (LTV.pieceSet || 'cburnett') + '/';
  }
  var SVG_NS = 'http://www.w3.org/2000/svg';

  // ---------------------------------------------------------------- chess helpers

  // { board: { e1: 'wK', ... }, turn: 'w'|'b', fullmove: n }
  function parseFen(fen) {
    var parts = (fen || '').split(/\s+/);
    // Crazyhouse adds the pocket in brackets; it is not part of the board.
    var rows = (parts[0] || '').replace(/\[.*$/, '').split('/');
    var board = {};
    for (var i = 0; i < 8 && i < rows.length; i++) {
      var rank = 8 - i;
      var f = 0;
      for (var j = 0; j < rows[i].length; j++) {
        var ch = rows[i].charAt(j);
        if (ch >= '1' && ch <= '8') {
          f += parseInt(ch, 10);
        } else if (/[pnbrqk]/i.test(ch)) {
          board[FILES.charAt(f) + rank] = (ch === ch.toUpperCase() ? 'w' : 'b') + ch.toUpperCase();
          f++;
        }
      }
    }
    return {
      board: board,
      turn: parts[1] === 'b' ? 'b' : 'w',
      fullmove: parseInt(parts[5], 10) || 1
    };
  }

  function copy(obj) {
    var out = {};
    for (var k in obj) if (obj.hasOwnProperty(k)) out[k] = obj[k];
    return out;
  }

  // Applies a UCI move (e2e4, e7e8q, e1g1 or king-takes-rook in Chess960).
  // Returns { pos, san } where san is short notation without check signs
  // or disambiguation, which is enough for showing an engine line.
  function applyUci(pos, uci) {
    var from = uci.substr(0, 2);
    var to = uci.substr(2, 2);
    var promo = uci.charAt(4);
    var b = copy(pos.board);
    var piece = b[from];
    if (!piece) return null;
    var color = piece.charAt(0);
    var type = piece.charAt(1);
    var target = b[to];
    var df = FILES.indexOf(to.charAt(0)) - FILES.indexOf(from.charAt(0));
    var san;

    var ontoOwnRook = target && target.charAt(0) === color && target.charAt(1) === 'R';
    if (type === 'K' && (Math.abs(df) === 2 || ontoOwnRook)) {
      var rank = from.charAt(1);
      var kingSide = df > 0;
      var rookFrom = ontoOwnRook ? to : (kingSide ? 'h' : 'a') + rank;
      delete b[from];
      delete b[rookFrom];
      b[(kingSide ? 'g' : 'c') + rank] = color + 'K';
      b[(kingSide ? 'f' : 'd') + rank] = color + 'R';
      san = kingSide ? 'O-O' : 'O-O-O';
    } else {
      var capture = !!target;
      if (type === 'P' && df !== 0 && !target) {
        delete b[to.charAt(0) + from.charAt(1)];   // en passant
        capture = true;
      }
      delete b[from];
      b[to] = promo ? color + promo.toUpperCase() : piece;
      if (type === 'P') {
        san = (capture ? from.charAt(0) + 'x' : '') + to + (promo ? '=' + promo.toUpperCase() : '');
      } else {
        san = type + (capture ? 'x' : '') + to;
      }
    }
    return {
      pos: { board: b, turn: color === 'w' ? 'b' : 'w', fullmove: pos.fullmove + (color === 'b' ? 1 : 0) },
      san: san
    };
  }

  // "1. e4 e5 2. Nf3" style text for the first `max` moves of a line.
  function lineToText(fen, moves, max) {
    var pos = parseFen(fen);
    var out = [];
    for (var i = 0; i < moves.length && i < max; i++) {
      var r = applyUci(pos, moves[i]);
      if (!r) break;
      if (pos.turn === 'w') out.push(pos.fullmove + '.');
      else if (i === 0) out.push(pos.fullmove + '…');
      out.push(r.san);
      pos = r.pos;
    }
    return out.join(' ');
  }

  // ---------------------------------------------------------------- board view

  function Board(el, size) {
    this.el = el;
    this.size = size;
    this.sq = size / 8;
    this.orientation = 'white';
    this.squares = {};
    this.lastFrom = null;
    this.lastTo = null;

    for (var r = 0; r < 8; r++) {
      for (var f = 0; f < 8; f++) {
        var name = FILES.charAt(f) + (r + 1);
        var sqEl = document.createElement('div');
        sqEl.className = 'sq ' + ((f + r) % 2 === 0 ? 'dark' : 'light');
        var piece = document.createElement('div');
        piece.className = 'piece';
        sqEl.appendChild(piece);
        el.appendChild(sqEl);
        this.squares[name] = { el: sqEl, piece: piece, file: f, rank: r, code: '' };
      }
    }

    this.svg = document.createElementNS(SVG_NS, 'svg');
    this.svg.setAttribute('class', 'arrows');
    this.svg.setAttribute('viewBox', '0 0 8 8');
    this.svg.setAttribute('width', String(size));
    this.svg.setAttribute('height', String(size));
    el.appendChild(this.svg);

    this.place();
    preloadPieces();
  }

  function preloadPieces() {
    var codes = ['K', 'Q', 'R', 'B', 'N', 'P'];
    for (var i = 0; i < codes.length; i++) {
      new Image().src = pieceUrl() + 'w' + codes[i] + '.svg';
      new Image().src = pieceUrl() + 'b' + codes[i] + '.svg';
    }
  }

  // Screen column/row (0-7, top-left origin) of a square name.
  Board.prototype.xy = function (name) {
    var f = FILES.indexOf(name.charAt(0));
    var r = parseInt(name.charAt(1), 10) - 1;
    var flip = this.orientation === 'black';
    return { x: flip ? 7 - f : f, y: flip ? r : 7 - r };
  };

  Board.prototype.place = function () {
    for (var name in this.squares) {
      if (!this.squares.hasOwnProperty(name)) continue;
      var s = this.squares[name];
      var p = this.xy(name);
      s.el.style.left = (p.x * this.sq) + 'px';
      s.el.style.top = (p.y * this.sq) + 'px';

      var old = s.el.querySelectorAll('.coord');
      for (var i = 0; i < old.length; i++) s.el.removeChild(old[i]);
      if (p.x === 0) addCoord(s.el, 'rank', String(s.rank + 1));
      if (p.y === 7) addCoord(s.el, 'file', FILES.charAt(s.file));
    }
  };

  function addCoord(el, cls, text) {
    var c = document.createElement('span');
    c.className = 'coord ' + cls;
    c.textContent = text;
    el.appendChild(c);
  }

  Board.prototype.setOrientation = function (o) {
    if (o === this.orientation) return;
    this.orientation = o;
    this.place();
    this.setArrow(null);
  };

  function toggleLast(s, on) {
    var has = s.el.className.indexOf(' last') !== -1;
    if (on && !has) s.el.className += ' last';
    else if (!on && has) s.el.className = s.el.className.replace(' last', '');
  }

  // Draws a position. Returns the parsed board map.
  Board.prototype.render = function (fen, lastMove) {
    var pos = parseFen(fen).board;
    var from = lastMove ? lastMove.substr(0, 2) : null;
    var to = lastMove ? lastMove.substr(2, 2) : null;
    for (var name in this.squares) {
      if (!this.squares.hasOwnProperty(name)) continue;
      var s = this.squares[name];
      var code = pos[name] || '';
      if (s.code !== code) {
        s.piece.style.backgroundImage = code ? 'url(' + pieceUrl() + code + '.svg)' : 'none';
        s.code = code;
      }
      toggleLast(s, name === from || name === to);
    }
    return pos;
  };

  // After the piece set changed: draw every piece again on the next render.
  Board.prototype.forgetPieces = function () {
    for (var name in this.squares) if (this.squares.hasOwnProperty(name)) this.squares[name].code = '?';
    preloadPieces();
  };

  // Square under a point in page pixels (for the Magic Remote pointer).
  Board.prototype.squareAt = function (clientX, clientY) {
    var r = this.el.getBoundingClientRect();
    var zoom = r.width / this.size || 1;
    var x = Math.floor((clientX - r.left) / (this.sq * zoom));
    var y = Math.floor((clientY - r.top) / (this.sq * zoom));
    if (x < 0 || x > 7 || y < 0 || y > 7) return null;
    var flip = this.orientation === 'black';
    return FILES.charAt(flip ? 7 - x : x) + (flip ? y + 1 : 8 - y);
  };

  Board.prototype.clear = function () {
    for (var name in this.squares) {
      if (!this.squares.hasOwnProperty(name)) continue;
      var s = this.squares[name];
      s.piece.style.backgroundImage = 'none';
      s.code = '';
      toggleLast(s, false);
    }
    this.setArrow(null);
  };

  // Draws one arrow for a UCI move, or removes it with null.
  Board.prototype.setArrow = function (uci) {
    this.setArrows(uci ? [uci] : []);
  };

  // Draws arrows for several moves: the first is the engine's best move and
  // the others fade out. Moves that repeat an earlier arrow are skipped.
  Board.prototype.setArrows = function (moves) {
    var key = moves.join(',');
    if (key === this.arrowKey) return;
    this.arrowKey = key;
    while (this.svg.firstChild) this.svg.removeChild(this.svg.firstChild);
    var seen = {};
    // Draw the weakest first so the best move ends up on top.
    for (var i = moves.length - 1; i >= 0; i--) {
      var uci = moves[i];
      if (!/^[a-h][1-8][a-h][1-8]/.test(uci || '') || seen[uci.substr(0, 4)]) continue;
      seen[uci.substr(0, 4)] = 1;
      var poly = arrowShape(this.xy(uci.substr(0, 2)), this.xy(uci.substr(2, 2)));
      if (!poly) continue;
      poly.setAttribute('class', 'arrow arrow-' + (i + 1));
      this.svg.appendChild(poly);
    }
  };

  function arrowShape(a, b) {
    var x1 = a.x + 0.5, y1 = a.y + 0.5, x2 = b.x + 0.5, y2 = b.y + 0.5;
    var dx = x2 - x1, dy = y2 - y1;
    var len = Math.sqrt(dx * dx + dy * dy);
    if (len === 0) return null;
    var ux = dx / len, uy = dy / len;   // along the arrow
    var nx = -uy, ny = ux;              // across the arrow
    var shaft = 0.09, head = 0.27, headLen = 0.42, start = 0.18;

    function pt(along, across) {
      return (x1 + ux * along + nx * across).toFixed(3) + ',' + (y1 + uy * along + ny * across).toFixed(3);
    }
    var neck = len - headLen;
    var poly = document.createElementNS(SVG_NS, 'polygon');
    poly.setAttribute('points', [
      pt(start, shaft), pt(neck, shaft), pt(neck, head), pt(len, 0),
      pt(neck, -head), pt(neck, -shaft), pt(start, -shaft)
    ].join(' '));
    return poly;
  }

  // ---------------------------------------------------------------- mini boards

  // HTML for a small board inside an element with class "mini". Only the
  // pieces and last-move squares are elements; the squares are the
  // element's background, so a page of boards stays light for the TV.
  function miniBoardHtml(fen, lastMove, orientation) {
    var pos = fen ? parseFen(fen).board : {};
    var flip = orientation === 'black';
    var html = '';

    function place(name) {
      var f = FILES.indexOf(name.charAt(0));
      var r = parseInt(name.charAt(1), 10) - 1;
      if (f < 0 || f > 7 || !(r >= 0 && r <= 7)) return null;
      var x = flip ? 7 - f : f;
      var y = flip ? r : 7 - r;
      return 'left:' + (x * 12.5) + '%;top:' + (y * 12.5) + '%';
    }

    if (/^[a-h][1-8][a-h][1-8]/.test(lastMove || '')) {
      var a = place(lastMove.substr(0, 2));
      var b = place(lastMove.substr(2, 2));
      if (a) html += '<i class="m-last" style="' + a + '"></i>';
      if (b) html += '<i class="m-last" style="' + b + '"></i>';
    }
    for (var name in pos) {
      if (!pos.hasOwnProperty(name)) continue;
      var at = place(name);
      if (!at) continue;
      html += '<i class="m-piece" style="' + at + ';background-image:url(' + pieceUrl() + pos[name] + '.svg)"></i>';
    }
    return html;
  }

  LTV.parseFen = parseFen;
  LTV.miniBoardHtml = miniBoardHtml;
  LTV.lineToText = lineToText;
  LTV.Board = Board;
})();
