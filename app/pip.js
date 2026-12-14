/*
 * The second board: a small live board in the side panel, showing either
 * the game watched before the current one or a live game of one of your
 * favourite players. It keeps itself up to date. Plain ES5 for old TVs.
 */
(function () {
  'use strict';

  var LTV = window.LTV;
  var $ = LTV.$, setText = LTV.setText, setClass = LTV.setClass;
  var API = LTV.API;
  var POLL_MS = 8000;

  // app: { current(), onChange(), browse() }
  function Pip(app) {
    this.app = app;
    this.source = null;     // { kind: 'broadcast'|'tv'|'game', ... } or 'favourite'
    this.data = null;       // { label, fen, lastMove, orientation, top, bottom, status }
    this.timer = null;
    this.fenKey = null;
    this.root = $('pip');
  }

  Pip.prototype.visible = function () {
    return !!(this.source && this.data);
  };

  Pip.prototype.setSource = function (source) {
    this.source = source;
    this.data = null;
    this.fenKey = null;
    clearInterval(this.timer);
    this.timer = null;
    if (source) {
      var self = this;
      this.refresh();
      this.timer = setInterval(function () { self.refresh(); }, POLL_MS);
    }
    this.render(true);
  };

  Pip.prototype.refresh = function () {
    var src = this.source;
    var self = this;
    if (!src || document.hidden) return;
    if (src === 'favourite') return this.refreshFavourite();
    // "Previous game" follows the app: it changes when you switch games.
    var prev = this.app.current().previous;
    if (prev && prev !== src && this.source && this.source.kind) {
      this.source = src = prev;
    }
    if (src.kind === 'broadcast') {
      LTV.getJson(API + '/api/broadcast/-/-/' + src.roundId, function (err, data) {
        if (err || !data || self.source !== src) return;
        var games = data.games || [];
        for (var i = 0; i < games.length; i++) {
          if (games[i].id === src.gameId) return self.setBroadcast(games[i], 'Board ' + (i + 1) + ' · ' + (data.tour ? data.tour.name : src.label));
        }
      });
    } else if (src.kind === 'tv') {
      LTV.fetchTvBoards(function (err, channels, byId) {
        if (err || self.source !== src) return;
        var def = LTV.CHANNELS[src.channel];
        var ch = channels[def.key];
        var g = ch && byId[ch.gameId];
        if (g) self.setLichess(g, def.label, ch.color === 'black' ? 'black' : 'white');
      });
    } else if (src.kind === 'game') {
      LTV.postNdjson(API + '/api/games/export/_ids?moves=false&lastFen=true&clocks=false&opening=false',
        src.gameId, function (err, games) {
          if (!err && games && games[0] && self.source === src) self.setLichess(games[0], src.label, 'white');
        });
    }
  };

  Pip.prototype.refreshFavourite = function () {
    var self = this;
    var browse = this.app.browse();
    if (!browse) return;
    browse.loadBroadcasts(function () {
      browse.loadFavGames(function () {
        if (self.source !== 'favourite') return;
        var cur = self.app.current();
        var favs = browse.favGames || [];
        for (var i = 0; i < favs.length; i++) {
          var g = favs[i].games[favs[i].index];
          if (g.id === cur.gameId) continue;
          return self.setBroadcast(g, '★ B' + (favs[i].index + 1) + ' · ' + favs[i].entry.tourName);
        }
        self.data = { empty: true, label: '★ Your players', status: LTV.favouriteNames().length
          ? 'None of your players is playing right now' : 'Star players in a tournament’s Players list' };
        self.render(true);
      });
    });
  };

  Pip.prototype.setBroadcast = function (g, label) {
    var ps = g.players || [];
    var st = LTV.gameStatus(g);
    this.data = {
      label: label,
      fen: g.fen,
      lastMove: g.lastMove,
      orientation: 'white',
      top: player(ps[1]),
      bottom: player(ps[0]),
      status: st === 'live' ? '● LIVE' : st
    };
    this.render();
  };

  Pip.prototype.setLichess = function (g, label, orientation) {
    var p = g.players || {};
    var top = orientation === 'white' ? 'black' : 'white';
    this.data = {
      label: label,
      fen: g.lastFen,
      lastMove: g.lastMove,
      orientation: orientation,
      top: lichessPlayer(p[top]),
      bottom: lichessPlayer(p[top === 'white' ? 'black' : 'white']),
      status: g.status === 'started' ? '● LIVE' : (g.winner ? g.winner + ' wins' : g.status)
    };
    this.render();
  };

  function player(p) {
    if (!p) return '';
    return (p.title ? p.title + ' ' : '') + LTV.starName(LTV.shortName(p.name)) + (p.rating ? '  ' + p.rating : '');
  }

  function lichessPlayer(p) {
    if (!p) return '';
    var u = p.user || {};
    return (u.title ? u.title + ' ' : '') + (u.name || 'Anonymous') + (p.rating ? '  ' + p.rating : '');
  }

  Pip.prototype.render = function (force) {
    var d = this.data;
    var was = this.root.className;
    setClass(this.root, d ? '' : 'hidden');
    if (d) {
      setText('pip-label', d.label || '');
      setText('pip-status', d.status || '');
      setText('pip-top', d.top || '');
      setText('pip-bottom', d.bottom || '');
      var key = (d.fen || '') + '|' + (d.lastMove || '') + '|' + d.orientation + '|' + (LTV.pieceSet || '');
      if (force || key !== this.fenKey) {
        this.fenKey = key;
        $('pip-board').innerHTML = d.fen ? LTV.miniBoardHtml(d.fen, d.lastMove, d.orientation) : '';
      }
    }
    if (was !== this.root.className) this.app.onChange();
  };

  LTV.Pip = Pip;
})();
