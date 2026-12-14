/*
 * The 4-board view: four games side by side. For a broadcast it shows the
 * boards of the round four at a time; for Lichess TV it shows four
 * channels. Plain ES5 for old TVs.
 */
(function () {
  'use strict';

  var LTV = window.LTV;
  var $ = LTV.$, el = LTV.el, setText = LTV.setText, setClass = LTV.setClass;
  var KEY = LTV.KEY;

  var PER_PAGE = 4;
  var TV_POLL_MS = 8000;

  // app: { current(), watchGame(tour, id), watchChannel(i), closeQuad() }
  function Quad(app) {
    this.app = app;
    this.isOpen = false;
    this.page = 0;
    this.focus = 0;
    this.timer = null;
    this.clockTimer = null;
    this.tv = null;          // { channels, byId, at }
    this.root = $('quad');
    this.cells = [];
    this.build();
  }

  Quad.prototype.build = function () {
    var self = this;
    for (var i = 0; i < PER_PAGE; i++) {
      var cell = el('div', 'qcell');
      var mini = el('div', 'mini qboard');
      var info = el('div', 'qinfo');
      var head = el('div', 'qhead');
      var label = el('span', 'qlabel');
      var badge = el('span', 'qbadge');
      head.appendChild(label);
      head.appendChild(badge);
      var top = qplayer();
      var status = el('div', 'qstatus');
      var bottom = qplayer();
      info.appendChild(head);
      info.appendChild(top.el);
      info.appendChild(status);
      info.appendChild(bottom.el);
      cell.appendChild(mini);
      cell.appendChild(info);
      cell.setAttribute('data-q', String(i));
      this.root.appendChild(cell);
      this.cells.push({ el: cell, mini: mini, label: label, badge: badge, top: top, bottom: bottom, status: status, fenKey: null, clocks: null });
    }
    this.footer = el('div', 'qfoot');
    this.root.appendChild(this.footer);
    this.root.onclick = function (e) {
      var t = e.target;
      while (t && t !== self.root) {
        if (t.getAttribute && t.getAttribute('data-q') !== null) {
          self.focus = parseInt(t.getAttribute('data-q'), 10);
          self.applyFocus();
          self.open();
          return;
        }
        t = t.parentNode;
      }
    };
  };

  function qplayer() {
    var row = el('div', 'qp');
    var who = el('div', 'qp-who');
    var title = el('span', 'qp-title');
    var name = el('span', 'qp-name');
    who.appendChild(title);
    who.appendChild(name);
    var meta = el('div', 'qp-meta');
    var clock = el('div', 'qp-clock');
    var left = el('div', 'qp-left');
    left.appendChild(who);
    left.appendChild(meta);
    row.appendChild(left);
    row.appendChild(clock);
    return { el: row, title: title, name: name, meta: meta, clock: clock };
  }

  // ---------------------------------------------------------------- open / close

  Quad.prototype.show = function () {
    var cur = this.app.current();
    this.isOpen = true;
    // Start on the page of the game being watched, with it focused.
    var at = 0;
    if (cur.mode === 'broadcast' && cur.tour) {
      for (var i = 0; i < cur.tour.games.length; i++) if (cur.tour.games[i].id === cur.gameId) at = i;
    } else {
      at = cur.channel;
    }
    this.page = Math.floor(at / PER_PAGE);
    this.focus = at % PER_PAGE;
    setClass(this.root, '');
    this.render();
    this.applyFocus();
    var self = this;
    clearInterval(this.timer);
    if (cur.mode === 'tv') {
      this.tv = null;
      this.refreshTv();
      this.timer = setInterval(function () { self.refreshTv(); }, TV_POLL_MS);
    }
    clearInterval(this.clockTimer);
    this.clockTimer = setInterval(function () { self.tickClocks(); }, 500);
  };

  Quad.prototype.hide = function () {
    this.isOpen = false;
    setClass(this.root, 'hidden');
    clearInterval(this.timer);
    clearInterval(this.clockTimer);
    this.timer = null;
  };

  Quad.prototype.count = function () {
    var cur = this.app.current();
    return cur.mode === 'broadcast' && cur.tour ? cur.tour.games.length : LTV.CHANNELS.length;
  };

  Quad.prototype.pages = function () {
    return Math.max(1, Math.ceil(this.count() / PER_PAGE));
  };

  Quad.prototype.setPage = function (p) {
    var n = this.pages();
    this.page = ((p % n) + n) % n;
    for (var i = 0; i < this.cells.length; i++) this.cells[i].fenKey = null;
    this.render();
    this.applyFocus();
  };

  Quad.prototype.nextPage = function () { this.setPage(this.page + 1); };

  // ---------------------------------------------------------------- data

  Quad.prototype.refreshTv = function () {
    var self = this;
    LTV.fetchTvBoards(function (err, channels, byId) {
      if (err || !self.isOpen) return;
      self.tv = { channels: channels, byId: byId, at: Date.now() };
      self.render();
    });
  };

  // Called by the app after it refreshed the broadcast round.
  Quad.prototype.render = function () {
    if (!this.isOpen) return;
    var cur = this.app.current();
    var bc = cur.mode === 'broadcast' && cur.tour;
    for (var i = 0; i < PER_PAGE; i++) {
      var idx = this.page * PER_PAGE + i;
      var cell = this.cells[i];
      if (bc) this.fillBroadcast(cell, cur.tour.games[idx], idx);
      else this.fillTv(cell, idx);
    }
    var title = bc ? cur.tour.tourName + '  ·  ' + cur.tour.roundName : 'Lichess TV';
    setText(this.footer, title + '   ·   page ' + (this.page + 1) + ' of ' + this.pages() +
      '      ◀ ▶ ▲ ▼ select   OK watch   CH ± more boards   BACK one board');
  };

  function fillPlayer(p, data) {
    data = data || {};
    setText(p.title, data.title || '');
    setText(p.name, data.name || '');
    setText(p.meta, data.meta || '');
  }

  Quad.prototype.fillBroadcast = function (cell, g, idx) {
    setClass(cell.el, 'qcell' + (g ? '' : ' empty') + (this.isCurrent(g ? g.id : null) ? ' current' : ''));
    if (!g) { this.blank(cell); return; }
    var ps = g.players || [];
    setText(cell.label, 'Board ' + (idx + 1));
    var st = LTV.gameStatus(g);
    setText(cell.badge, st === 'live' ? '● LIVE' : st);
    setClass(cell.badge, 'qbadge' + (st === 'live' ? ' live' : ''));
    fillPlayer(cell.top, bcPlayer(ps[1]));
    fillPlayer(cell.bottom, bcPlayer(ps[0]));
    var c = LTV.broadcastClocks(g);
    cell.clocks = { white: c.white, black: c.black, turn: c.turn, live: c.live, at: Date.now(), topColor: 'black' };
    setText(cell.status, g.check === '#' ? 'Checkmate' : '');
    this.board(cell, g.fen, g.lastMove, 'white');
  };

  function bcPlayer(p) {
    if (!p) return {};
    var meta = [];
    if (p.rating) meta.push(String(p.rating));
    if (p.fed) meta.push(p.fed);
    return { name: LTV.starName(p.name || '?'), title: p.title || '', meta: meta.join('  ·  ') };
  }

  Quad.prototype.fillTv = function (cell, idx) {
    var chDef = LTV.CHANNELS[idx];
    setClass(cell.el, 'qcell' + (chDef ? '' : ' empty') + (this.isCurrent(idx) ? ' current' : ''));
    cell.clocks = null;
    if (!chDef) { this.blank(cell); return; }
    setText(cell.label, chDef.label);
    var ch = this.tv && this.tv.channels[chDef.key];
    var game = ch && this.tv.byId[ch.gameId];
    if (!game) {
      fillPlayer(cell.top, { name: this.tv ? 'No game right now' : 'Loading…' });
      fillPlayer(cell.bottom, {});
      setText(cell.badge, '');
      setText(cell.status, '');
      setText(cell.top.clock, '');
      setText(cell.bottom.clock, '');
      return;
    }
    var orientation = ch.color === 'black' ? 'black' : 'white';
    var top = orientation === 'white' ? 'black' : 'white';
    var players = game.players || {};
    fillPlayer(cell.top, tvPlayer(players[top]));
    fillPlayer(cell.bottom, tvPlayer(players[top === 'white' ? 'black' : 'white']));
    var speed = game.clock ? Math.floor(game.clock.initial / 60) + '+' + game.clock.increment : '';
    var live = game.status === 'started';
    setText(cell.badge, live ? '● LIVE  ' + speed : speed);
    setClass(cell.badge, 'qbadge' + (live ? ' live' : ''));
    setText(cell.status, live ? '' : statusText(game));
    setText(cell.top.clock, '');
    setText(cell.bottom.clock, '');
    this.board(cell, game.lastFen, game.lastMove, orientation);
  };

  function statusText(game) {
    if (game.winner === 'white') return 'White wins';
    if (game.winner === 'black') return 'Black wins';
    return game.status === 'draw' || game.status === 'stalemate' ? 'Draw' : '';
  }

  function tvPlayer(p) {
    if (!p) return {};
    var u = p.user || {};
    return {
      name: u.name || (p.aiLevel ? 'Stockfish level ' + p.aiLevel : 'Anonymous'),
      title: u.title || '',
      meta: p.rating ? String(p.rating) : ''
    };
  }

  Quad.prototype.blank = function (cell) {
    setText(cell.label, '');
    setText(cell.badge, '');
    setText(cell.status, '');
    fillPlayer(cell.top, {});
    fillPlayer(cell.bottom, {});
    setText(cell.top.clock, '');
    setText(cell.bottom.clock, '');
    cell.clocks = null;
    cell.fenKey = null;
    cell.mini.innerHTML = '';
  };

  Quad.prototype.board = function (cell, fen, lastMove, orientation) {
    var key = (fen || '') + '|' + (lastMove || '') + '|' + orientation;
    if (key === cell.fenKey) return;
    cell.fenKey = key;
    cell.mini.innerHTML = fen ? LTV.miniBoardHtml(fen, lastMove, orientation) : '';
  };

  Quad.prototype.isCurrent = function (id) {
    var cur = this.app.current();
    return cur.mode === 'broadcast' ? id === cur.gameId : id === cur.channel;
  };

  Quad.prototype.tickClocks = function () {
    for (var i = 0; i < this.cells.length; i++) {
      var cell = this.cells[i];
      var c = cell.clocks;
      if (!c) continue;
      var spent = (Date.now() - c.at) / 1000;
      var w = c.white, b = c.black;
      if (c.live && c.turn === 'w' && w !== null) w -= spent;
      if (c.live && c.turn === 'b' && b !== null) b -= spent;
      setText(cell.top.clock, b === null ? '' : LTV.formatClock(b));
      setText(cell.bottom.clock, w === null ? '' : LTV.formatClock(w));
      setClass(cell.top.clock, 'qp-clock' + (c.live && c.turn === 'b' ? ' running' : ''));
      setClass(cell.bottom.clock, 'qp-clock' + (c.live && c.turn === 'w' ? ' running' : ''));
    }
  };

  // ---------------------------------------------------------------- input

  Quad.prototype.applyFocus = function () {
    for (var i = 0; i < this.cells.length; i++) {
      var c = this.cells[i].el;
      c.className = c.className.replace(/\s*\bfocus\b/g, '') + (i === this.focus ? ' focus' : '');
    }
  };

  Quad.prototype.open = function () {
    var cur = this.app.current();
    var idx = this.page * PER_PAGE + this.focus;
    if (cur.mode === 'broadcast' && cur.tour) {
      var g = cur.tour.games[idx];
      if (g) this.app.watchGame(cur.tour, g.id);
    } else if (LTV.CHANNELS[idx]) {
      this.app.watchChannel(idx);
    }
    this.app.closeQuad();
  };

  Quad.prototype.key = function (k) {
    var f = this.focus;
    if (k === KEY.LEFT && f % 2 === 1) f--;
    else if (k === KEY.RIGHT && f % 2 === 0) f++;
    else if (k === KEY.UP && f >= 2) f -= 2;
    else if (k === KEY.DOWN && f < 2) f += 2;
    // Past the edge: the previous or next four boards.
    else if (k === KEY.LEFT || k === KEY.UP || k === KEY.CH_DOWN) { this.setPage(this.page - 1); return true; }
    else if (k === KEY.RIGHT || k === KEY.DOWN || k === KEY.CH_UP) { this.setPage(this.page + 1); return true; }
    else if (k === KEY.ENTER) { this.open(); return true; }
    else if (k === KEY.BACK || k === KEY.ESC || k === KEY.BACKSPACE) { this.app.closeQuad(); return true; }
    else return false;
    this.focus = f;
    this.applyFocus();
    return true;
  };

  LTV.Quad = Quad;
})();
