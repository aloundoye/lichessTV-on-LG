/*
 * The Browse screen: a full-screen overlay with three tabs.
 *
 *   TV          a grid of the 16 Lichess TV channels with live mini boards
 *   Broadcasts  live tournaments; picking one opens its page with group
 *               tabs, a round picker and a grid of every board, like the
 *               broadcast page on lichess.org
 *   Settings    analysis options
 *
 * Navigation is built from "zones": the tab bar, rows of chips, grids of
 * cards and lists. Arrow keys move inside a zone and step to the next zone
 * at its edge. Plain ES5 for old TVs.
 */
(function () {
  'use strict';

  var LTV = window.LTV;
  var $ = LTV.$, el = LTV.el, setText = LTV.setText, setClass = LTV.setClass;
  var KEY = LTV.KEY, API = LTV.API;

  var TV_POLL_MS = 8000;
  var ROUND_POLL_MS = 7000;
  var LIST_TTL_MS = 60000;
  var COLS = 5;
  // Zones of the tournament page: tabs, groups, rounds, Boards|Players, content.
  var CONTENT_ZONE = 4;
  var YOU_TTL_MS = 30000;

  var TABS = [
    { view: 'tv', label: 'TV' },
    { view: 'broadcasts', label: 'Broadcasts' },
    { view: 'you', label: 'You' },
    { view: 'puzzles', label: 'Puzzles' },
    { view: 'settings', label: 'Settings' }
  ];

  // app: {
  //   watchChannel(index), watchGame(tourContext, gameId),
  //   current() -> { mode, channel, roundId, gameId },
  //   settingRows() -> [{ label, value, hint }], adjustSetting(index, dir)
  // }
  function Browse(app) {
    this.app = app;
    this.isOpen = false;
    this.view = 'tv';
    this.zones = [];
    this.zone = 0;
    this.timer = null;
    this.tvCards = null;
    this.broadcasts = null;
    this.broadcastsAt = 0;
    this.tour = null;
    this.wantZone = null;

    this.root = $('browse');
    this.scroller = $('browse-scroll');
    this.content = $('browse-content');
    this.buildTabs();
  }

  // ---------------------------------------------------------------- open / close

  Browse.prototype.show = function (view) {
    this.isOpen = true;
    setClass(this.root, '');
    this.setView(view || this.view);
  };

  Browse.prototype.close = function () {
    this.isOpen = false;
    setClass(this.root, 'hidden');
    this.stopTimer();
  };

  Browse.prototype.setView = function (view) {
    this.stopTimer();
    this.view = view;
    this.zone = 1;
    // Focus the first content zone, now or once its data has loaded.
    if (this.wantZone === null || this.wantZone === undefined) this.wantZone = 1;
    this.render();
  };

  Browse.prototype.stopTimer = function () {
    clearInterval(this.timer);
    this.timer = null;
  };

  // ---------------------------------------------------------------- tabs

  Browse.prototype.buildTabs = function () {
    var bar = $('browse-tabs');
    this.tabEls = [];
    for (var i = 0; i < TABS.length; i++) {
      var t = el('span', 'btab', TABS[i].label);
      t.setAttribute('data-zone', '0');
      t.setAttribute('data-idx', String(i));
      bar.appendChild(t);
      this.tabEls.push(t);
    }
  };

  Browse.prototype.tabZone = function () {
    var self = this;
    var active = this.view === 'tour' || this.view === 'player' ? 'broadcasts' : this.view;
    var idx = 0;
    for (var i = 0; i < TABS.length; i++) {
      setClass(this.tabEls[i], 'btab' + (TABS[i].view === active ? ' active' : ''));
      if (TABS[i].view === active) idx = i;
    }
    return {
      type: 'row',
      items: this.tabEls,
      idx: idx,
      // Moving along the tab bar switches the view straight away.
      move: function (i) { self.setView(TABS[i].view); self.wantZone = null; self.zone = 0; self.applyFocus(); },
      select: function (i) { self.setView(TABS[i].view); }
    };
  };

  // ---------------------------------------------------------------- rendering

  Browse.prototype.render = function () {
    while (this.content.firstChild) this.content.removeChild(this.content.firstChild);
    this.scroller.scrollTop = 0;
    var zones;
    if (this.view === 'tv') zones = this.renderTv();
    else if (this.view === 'broadcasts') zones = this.renderBroadcasts();
    else if (this.view === 'tour' && this.tour) zones = this.renderTour();
    else if (this.view === 'tour') { this.view = 'broadcasts'; zones = this.renderBroadcasts(); }
    else if (this.view === 'player' && this.card) zones = this.renderPlayerCard();
    else if (this.view === 'you') zones = this.renderYou();
    else if (this.view === 'puzzles') zones = this.renderPuzzles();
    else zones = this.renderSettings();
    this.setZones(zones);
    this.updateHint();
  };

  Browse.prototype.setZones = function (zones) {
    var keepZone = this.zone;
    this.zones = [this.tabZone()].concat(zones);
    for (var z = 0; z < this.zones.length; z++) {
      var items = this.zones[z].items;
      for (var i = 0; i < items.length; i++) {
        items[i].setAttribute('data-zone', String(z));
        items[i].setAttribute('data-idx', String(i));
      }
    }
    // A requested zone that is empty (e.g. no favourites) hands the focus
    // to the next zone below it that has items.
    var want = this.wantZone;
    if (want !== null && want !== undefined) {
      var w = want;
      while (w < this.zones.length && !this.zones[w].items.length) w++;
      if (w < this.zones.length) {
        keepZone = w;
        this.wantZone = null;
      }
    }
    this.zone = Math.min(keepZone, this.zones.length - 1);
    // Skip empty zones: look further down first, then back up.
    var z = this.zone;
    while (z < this.zones.length && !this.zones[z].items.length) z++;
    if (z >= this.zones.length) {
      z = this.zone;
      while (z > 0 && !this.zones[z].items.length) z--;
    }
    this.zone = z;
    this.applyFocus();
  };

  // Ask for a zone to get the focus, now or as soon as it has items.
  Browse.prototype.focusZone = function (z) {
    this.wantZone = z;
    if (this.zones[z] && this.zones[z].items.length) {
      this.wantZone = null;
      this.zone = z;
      this.applyFocus();
    }
  };

  Browse.prototype.updateHint = function () {
    // Browse is the home screen: Back leaves the app, unless it was
    // opened on top of a game, where Back returns to that game.
    var back = this.fromGame ? 'BACK game' : 'BACK exit';
    var players = this.view === 'tour' && this.tour && this.tour.panel === 'players';
    var text = this.view === 'settings' ? '◀ ▶ change   ▲ ▼ move   ' + back
      : players ? 'OK player card   ▶ ★ favourite   ▲ ▼ move   BACK tournaments'
      : this.view === 'player' ? 'OK watch game   ▲ ▼ move   BACK players'
      : this.view === 'tour' ? 'OK watch   ▲ ▼ ◀ ▶ move   BACK tournaments'
      : 'OK watch   ▲ ▼ ◀ ▶ move   ' + back;
    setText('browse-hint', text);
  };

  function sectionTitle(parent, eyebrow, title, sub) {
    var head = el('div', 'bhead');
    if (eyebrow) head.appendChild(el('div', 'eyebrow', eyebrow));
    head.appendChild(el('h1', 'btitle', title));
    if (sub) head.appendChild(el('div', 'bsub', sub));
    parent.appendChild(head);
    return head;
  }

  // ---------------------------------------------------------------- cards

  function playerRow(cls) {
    var row = el('div', 'cp ' + cls);
    var title = el('span', 'cp-title');
    var name = el('span', 'cp-name');
    var rating = el('span', 'cp-rating');
    var clock = el('span', 'cp-clock');
    row.appendChild(title);
    row.appendChild(name);
    row.appendChild(rating);
    row.appendChild(clock);
    return { el: row, title: title, name: name, rating: rating, clock: clock };
  }

  function makeCard() {
    var card = el('div', 'card');
    var head = el('div', 'card-head');
    var label = el('span', 'card-label');
    var right = el('span', 'card-right');
    head.appendChild(label);
    head.appendChild(right);
    var top = playerRow('top');
    var mini = el('div', 'mini');
    var bottom = playerRow('bottom');
    card.appendChild(head);
    card.appendChild(top.el);
    card.appendChild(mini);
    card.appendChild(bottom.el);
    return { el: card, label: label, right: right, top: top, mini: mini, bottom: bottom, fenKey: null };
  }

  // p: { name, title, rating, clock (seconds or null), active }
  function fillPlayer(row, p) {
    p = p || {};
    setText(row.title, p.title || '');
    setText(row.name, p.name || '');
    setText(row.rating, p.rating ? String(p.rating) : '');
    setText(row.clock, p.clock === null || p.clock === undefined ? '' : LTV.formatClock(p.clock));
    setClass(row.clock, 'cp-clock' + (p.active ? ' active' : ''));
  }

  function fillBoard(card, fen, lastMove, orientation) {
    var key = (fen || '') + '|' + (lastMove || '') + '|' + orientation;
    if (key === card.fenKey) return;
    card.fenKey = key;
    card.mini.innerHTML = LTV.miniBoardHtml(fen, lastMove, orientation);
  }

  function setRight(card, text, live) {
    setText(card.right, text);
    setClass(card.right, 'card-right' + (live ? ' live' : ''));
  }

  // ---------------------------------------------------------------- TV view

  Browse.prototype.renderTv = function () {
    var self = this;
    sectionTitle(this.content, 'Lichess TV', 'Live channels', 'The best game being played right now in every category');
    var grid = el('div', 'grid');
    this.content.appendChild(grid);
    this.tvCards = [];
    var items = [];
    var cur = this.app.current();
    for (var i = 0; i < LTV.CHANNELS.length; i++) {
      var c = makeCard();
      setText(c.label, LTV.CHANNELS[i].label);
      setText(c.top.name, 'Loading…');
      if (cur.mode === 'tv' && cur.channel === i) c.el.className += ' current';
      grid.appendChild(c.el);
      this.tvCards.push(c);
      items.push(c.el);
    }
    this.refreshTv();
    this.timer = setInterval(function () { self.refreshTv(); }, TV_POLL_MS);
    return [{
      type: 'grid',
      cols: COLS,
      items: items,
      idx: cur.mode === 'tv' ? cur.channel : 0,
      select: function (i) { self.close(); self.app.watchChannel(i); }
    }];
  };

  Browse.prototype.refreshTv = function () {
    var self = this;
    var cards = this.tvCards;
    LTV.getJson(API + '/api/tv/channels', function (err, channels) {
      if (err || !channels || self.view !== 'tv' || self.tvCards !== cards) return;
      var ids = [];
      for (var k in channels) {
        if (channels.hasOwnProperty(k) && channels[k].gameId && ids.indexOf(channels[k].gameId) < 0) {
          ids.push(channels[k].gameId);
        }
      }
      if (!ids.length) return;
      LTV.postNdjson(API + '/api/games/export/_ids?moves=false&lastFen=true&clocks=false&opening=false',
        ids.join(','), function (err2, games) {
          if (err2 || self.view !== 'tv' || self.tvCards !== cards) return;
          var byId = {};
          for (var i = 0; i < (games || []).length; i++) byId[games[i].id] = games[i];
          for (var c = 0; c < LTV.CHANNELS.length; c++) {
            var ch = channels[LTV.CHANNELS[c].key];
            self.fillTvCard(cards[c], ch, ch ? byId[ch.gameId] : null);
          }
        });
    });
  };

  function tvPlayer(p) {
    if (!p) return {};
    var u = p.user || {};
    return {
      name: u.name || (p.aiLevel ? 'Stockfish level ' + p.aiLevel : 'Anonymous'),
      title: u.title || '',
      rating: p.rating || ''
    };
  }

  Browse.prototype.fillTvCard = function (card, ch, game) {
    if (!ch || !game) {
      fillPlayer(card.top, { name: ch ? 'Loading…' : 'No game right now' });
      fillPlayer(card.bottom, {});
      setRight(card, '', false);
      return;
    }
    var orientation = ch.color === 'black' ? 'black' : 'white';
    var players = game.players || {};
    var top = orientation === 'white' ? 'black' : 'white';
    var bottom = orientation === 'white' ? 'white' : 'black';
    var turn = (game.lastFen || '').split(' ')[1] === 'b' ? 'black' : 'white';
    var pt = tvPlayer(players[top]);
    var pb = tvPlayer(players[bottom]);
    pt.active = turn === top;
    pb.active = turn === bottom;
    fillPlayer(card.top, pt);
    fillPlayer(card.bottom, pb);
    var speed = game.clock ? Math.floor(game.clock.initial / 60) + '+' + game.clock.increment : '';
    setRight(card, game.status === 'started' ? '● LIVE  ' + speed : speed, game.status === 'started');
    fillBoard(card, game.lastFen, game.lastMove, orientation);
  };

  // ---------------------------------------------------------------- Broadcasts view

  Browse.prototype.loadBroadcasts = function (done) {
    var self = this;
    if (this.broadcasts && Date.now() - this.broadcastsAt < LIST_TTL_MS) return done();
    LTV.getJson(API + '/api/broadcast/top?page=1', function (err, data) {
      if (!err && data) {
        var list = [];
        var add = function (arr, upcoming) {
          for (var i = 0; arr && i < arr.length; i++) {
            var a = arr[i];
            if (!a.tour || !a.round) continue;
            list.push({
              tourId: a.tour.id,
              tourName: a.tour.name,
              roundId: a.round.id,
              roundName: a.round.name || '',
              live: !!a.round.ongoing,
              upcoming: upcoming,
              startsAt: a.round.startsAt,
              info: a.tour.info || {}
            });
          }
        };
        add(data.active, false);
        list.sort(function (x, y) { return (y.live ? 1 : 0) - (x.live ? 1 : 0); });
        add(data.upcoming, true);
        self.broadcasts = list;
        self.broadcastsAt = Date.now();
      } else if (!self.broadcasts) {
        self.broadcasts = [];
      }
      done();
    });
  };

  // Live games of favourite players, from the live broadcasts' rounds.
  Browse.prototype.loadFavGames = function (done) {
    var self = this;
    var names = LTV.favouriteNames();
    if (!names.length || !this.broadcasts) { this.favGames = []; return done(); }
    if (this.favGames && Date.now() - (this.favGamesAt || 0) < LIST_TTL_MS) return done();
    var live = [];
    for (var i = 0; i < this.broadcasts.length && live.length < 12; i++) {
      if (this.broadcasts[i].live) live.push(this.broadcasts[i]);
    }
    var found = [];
    var left = live.length;
    this.favGamesAt = Date.now();
    if (!left) { this.favGames = []; return done(); }
    live.forEach(function (b) {
      LTV.getJson(API + '/api/broadcast/-/-/' + b.roundId, function (err, data) {
        var games = !err && data ? data.games || [] : [];
        for (var g = 0; g < games.length; g++) {
          var ps = games[g].players || [];
          if ((ps[0] && LTV.isFavourite(ps[0].name)) || (ps[1] && LTV.isFavourite(ps[1].name))) {
            found.push({ entry: b, games: games, index: g });
          }
        }
        if (--left === 0) {
          self.favGames = found;
          done();
        }
      });
    });
  };

  Browse.prototype.renderFavourites = function () {
    var self = this;
    var zone = { type: 'grid', cols: COLS, items: [], idx: 0 };
    if (!LTV.favouriteNames().length) return zone;
    var favs = this.favGames || [];
    var head = el('div', 'bhead');
    head.appendChild(el('div', 'eyebrow', '★ Your players'));
    this.content.appendChild(head);
    if (!favs.length) {
      this.content.appendChild(el('div', 'fav-note', this.favGames
        ? 'None of your players is playing right now.'
        : 'Looking for your players…'));
      return zone;
    }
    var grid = el('div', 'grid');
    this.content.appendChild(grid);
    var cards = [];
    for (var i = 0; i < favs.length; i++) {
      var c = makeCard();
      grid.appendChild(c.el);
      zone.items.push(c.el);
      cards.push(c);
      var f = favs[i];
      var g = f.games[f.index];
      var ps = g.players || [];
      var clocks = LTV.broadcastClocks(g);
      setText(c.label, 'B' + (f.index + 1) + ' · ' + shortTourName({ tourName: f.entry.tourName }));
      var st = LTV.gameStatus(g);
      setRight(c, st === 'live' ? '● LIVE' : st, st === 'live');
      fillPlayer(c.top, bcPlayer(ps[1], clocks.black, clocks.live && clocks.turn === 'b'));
      fillPlayer(c.bottom, bcPlayer(ps[0], clocks.white, clocks.live && clocks.turn === 'w'));
      fillBoard(c, g.fen, g.lastMove, 'white');
    }
    zone.select = function (i) {
      var f2 = favs[i];
      if (!f2) return;
      var e = f2.entry;
      var tour = {
        tourId: e.tourId, tourName: e.tourName, groupName: '', groupTours: [], rounds: [],
        roundId: e.roundId, roundName: e.roundName, games: f2.games, loading: false, info: e.info
      };
      self.close();
      self.app.watchGame(tour, f2.games[f2.index].id);
    };
    return zone;
  };

  Browse.prototype.renderBroadcasts = function () {
    var self = this;
    sectionTitle(this.content, 'Broadcasts', 'Tournaments', 'Over-the-board events relayed live on Lichess');
    var favZone = this.renderFavourites();
    if (LTV.favouriteNames().length) this.content.appendChild(el('div', 'eyebrow blist-head', 'All tournaments'));
    var list = el('div', 'blist');
    this.content.appendChild(list);
    var zone = {
      type: 'list',
      items: [],
      idx: 0,
      select: function (i) { var b = self.broadcasts[i]; if (b) self.openTour(b); }
    };

    if (!this.broadcasts) {
      list.appendChild(el('div', 'bempty', 'Loading broadcasts…'));
    } else if (!this.broadcasts.length) {
      list.appendChild(el('div', 'bempty', 'No broadcasts right now'));
    }
    var cur = this.app.current();
    for (var i = 0; this.broadcasts && i < this.broadcasts.length; i++) {
      var b = this.broadcasts[i];
      var row = el('div', 'brow');
      var main = el('div', 'brow-main');
      main.appendChild(el('div', 'brow-name', b.tourName));
      var details = [];
      if (b.info.location) details.push(b.info.location);
      if (b.info.format) details.push(b.info.format);
      if (b.info.tc) details.push(b.info.tc);
      main.appendChild(el('div', 'brow-sub', details.join('  ·  ')));
      row.appendChild(main);
      var right = el('div', 'brow-right');
      if (b.live) right.appendChild(el('span', 'badge live', '● LIVE'));
      else if (b.upcoming) right.appendChild(el('span', 'badge', 'Soon'));
      right.appendChild(el('span', 'brow-round', b.roundName));
      row.appendChild(right);
      if (cur.mode === 'broadcast' && cur.tourId === b.tourId) row.className += ' current';
      list.appendChild(row);
      zone.items.push(row);
    }

    if (!this.broadcasts || Date.now() - this.broadcastsAt >= LIST_TTL_MS) {
      this.loadBroadcasts(function () {
        if (self.isOpen && self.view === 'broadcasts') self.renderKeepFocus();
      });
    } else if (LTV.favouriteNames().length && (!this.favGames || Date.now() - (this.favGamesAt || 0) >= LIST_TTL_MS)) {
      var atTop = this.zone === 2 && zone.idx === 0;
      this.loadFavGames(function () {
        if (!self.isOpen || self.view !== 'broadcasts') return;
        // Still at the top of the list: put the focus on your players.
        if (atTop && self.zone === 2 && self.zones[2].idx === 0 && self.favGames.length) self.wantZone = 1;
        self.renderKeepFocus();
      });
    }
    return [favZone, zone];
  };

  // ---------------------------------------------------------------- Tournament view

  // entry: { tourId, tourName, roundId, roundName }
  Browse.prototype.openTour = function (entry) {
    var self = this;
    var cur = this.app.current();
    // Reuse what is being watched so the page shows up instantly.
    if (cur.tour && cur.tour.tourId === entry.tourId) {
      this.tour = cur.tour;
    } else {
      this.tour = {
        tourId: entry.tourId,
        tourName: entry.tourName,
        groupName: '',
        groupTours: [],
        rounds: [],
        roundId: entry.roundId,
        roundName: entry.roundName || '',
        games: [],
        loading: true
      };
    }
    var tour = this.tour;
    this.wantZone = CONTENT_ZONE;   // the boards grid once it has boards
    this.setView('tour');
    LTV.getJson(API + '/api/broadcast/' + entry.tourId, function (err, data) {
      if (err || !data || self.tour !== tour) return;
      tour.tourName = data.tour ? data.tour.name : tour.tourName;
      tour.info = data.tour && data.tour.info ? data.tour.info : {};
      tour.rounds = data.rounds || [];
      tour.groupName = data.group ? data.group.name : '';
      tour.groupTours = data.group && data.group.tours ? data.group.tours : [];
      if (!tour.roundId) tour.roundId = data.defaultRoundId || (tour.rounds[0] && tour.rounds[0].id);
      self.loadRound(tour, tour.roundId);
    });
  };

  Browse.prototype.loadRound = function (tour, roundId) {
    var self = this;
    tour.roundId = roundId;
    for (var i = 0; i < tour.rounds.length; i++) {
      if (tour.rounds[i].id === roundId) tour.roundName = tour.rounds[i].name;
    }
    tour.loading = true;
    if (self.view === 'tour' && self.tour === tour) self.renderKeepFocus();
    LTV.getJson(API + '/api/broadcast/-/-/' + roundId, function (err, data) {
      if (self.tour !== tour || tour.roundId !== roundId) return;
      tour.loading = false;
      tour.games = !err && data ? data.games || [] : [];
      if (data && data.round) tour.roundName = data.round.name || tour.roundName;
      if (self.isOpen && self.view === 'tour') self.renderKeepFocus();
    });
  };

  Browse.prototype.pollRound = function () {
    var self = this;
    var tour = this.tour;
    if (!tour || !tour.roundId || tour.loading) return;
    var roundId = tour.roundId;
    LTV.getJson(API + '/api/broadcast/-/-/' + roundId, function (err, data) {
      if (err || !data || self.tour !== tour || tour.roundId !== roundId) return;
      tour.games = data.games || [];
      if (self.isOpen && self.view === 'tour') self.fillGameCards();
    });
  };

  // Re-render the tournament page without losing the focused zone and item.
  Browse.prototype.renderKeepFocus = function () {
    var zone = this.zone;
    var idx = this.zones[zone] ? this.zones[zone].idx : 0;
    var top = this.scroller.scrollTop;
    var wanted = this.wantZone !== null && this.wantZone !== undefined;
    this.stopTimer();
    this.render();
    // A zone asked for with focusZone() wins over the old focus.
    if (wanted && this.wantZone === null) {
      this.applyFocus();
      return;
    }
    if (this.zones[zone] && this.zones[zone].items.length) {
      this.zone = zone;
      this.zones[zone].idx = Math.min(idx, this.zones[zone].items.length - 1);
    }
    this.scroller.scrollTop = top;
    this.applyFocus();
  };

  function roundState(r) {
    if (r.ongoing) return 'live';
    if (r.finished) return 'done';
    return 'soon';
  }

  Browse.prototype.renderTour = function () {
    var self = this;
    var tour = this.tour;
    var zones = [];
    var groupLabel = tour.groupName || 'Broadcast';
    var sub = [];
    if (tour.info && tour.info.location) sub.push(tour.info.location);
    if (tour.info && tour.info.tc) sub.push(tour.info.tc);
    sectionTitle(this.content, groupLabel, tour.groupName ? shortTourName(tour) : tour.tourName, sub.join('  ·  '));


    // Group tabs (Group A, Group B, ...)
    var groupItems = [];
    if (tour.groupTours.length > 1) {
      var groups = el('div', 'chips');
      for (var g = 0; g < tour.groupTours.length; g++) {
        var gt = tour.groupTours[g];
        var chip = el('span', 'chip' + (gt.id === tour.tourId ? ' selected' : ''), gt.name);
        if (gt.live) chip.appendChild(el('span', 'dot live'));
        groups.appendChild(chip);
        groupItems.push(chip);
      }
      this.content.appendChild(labelled('Group', groups));
    }
    zones.push({
      type: 'row',
      items: groupItems,
      idx: indexOfId(tour.groupTours, tour.tourId),
      select: function (i) {
        var gt2 = tour.groupTours[i];
        if (gt2 && gt2.id !== tour.tourId) self.openTour({ tourId: gt2.id, tourName: gt2.name });
      }
    });

    // Rounds
    var roundItems = [];
    var rounds = el('div', 'chips scroll-x');
    for (var r = 0; r < tour.rounds.length; r++) {
      var rd = tour.rounds[r];
      var st = roundState(rd);
      var rc = el('span', 'chip round ' + st + (rd.id === tour.roundId ? ' selected' : ''), rd.name);
      if (st === 'live') rc.appendChild(el('span', 'dot live'));
      rounds.appendChild(rc);
      roundItems.push(rc);
    }
    if (!tour.rounds.length) rounds.appendChild(el('span', 'chip ghost', tour.roundName || 'Loading rounds…'));
    this.content.appendChild(labelled('Round', rounds));
    zones.push({
      type: 'row',
      items: roundItems,
      idx: indexOfId(tour.rounds, tour.roundId),
      select: function (i) {
        var rd2 = tour.rounds[i];
        if (rd2 && rd2.id !== tour.roundId) self.loadRound(tour, rd2.id);
      }
    });

    // Boards | Players switch, like the tabs on the Lichess broadcast page.
    var panel = tour.panel || 'boards';
    var panels = el('div', 'chips');
    var panelItems = [];
    var PANELS = [{ key: 'boards', label: 'Boards' }, { key: 'players', label: 'Players' }];
    for (var pi = 0; pi < PANELS.length; pi++) {
      var pc = el('span', 'chip' + (PANELS[pi].key === panel ? ' selected' : ''), PANELS[pi].label);
      panels.appendChild(pc);
      panelItems.push(pc);
    }
    this.content.appendChild(labelled('Show', panels));
    zones.push({
      type: 'row',
      items: panelItems,
      idx: panel === 'players' ? 1 : 0,
      select: function (i) {
        var want = PANELS[i].key;
        if (want === (tour.panel || 'boards')) return;
        tour.panel = want;
        self.wantZone = CONTENT_ZONE;
        self.renderKeepFocus();
      }
    });

    if (panel === 'players') {
      zones.push(this.renderPlayers(tour));
      this.timer = setInterval(function () { self.pollRound(); }, ROUND_POLL_MS);
      return zones;
    }

    // Boards grid
    var grid = el('div', 'grid');
    this.content.appendChild(grid);
    this.gameCards = [];
    var items = [];
    if (tour.loading && !tour.games.length) {
      grid.appendChild(el('div', 'bempty', 'Loading boards…'));
    } else if (!tour.games.length) {
      grid.appendChild(el('div', 'bempty', 'No boards in this round yet'));
    }
    var cur = this.app.current();
    var focusIdx = -1;
    for (var i = 0; i < tour.games.length; i++) {
      var c = makeCard();
      if (cur.gameId === tour.games[i].id) { c.el.className += ' current'; focusIdx = i; }
      grid.appendChild(c.el);
      this.gameCards.push(c);
      items.push(c.el);
    }
    this.fillGameCards();
    if (focusIdx < 0) {
      for (var j = 0; j < tour.games.length; j++) {
        if (LTV.gameStatus(tour.games[j]) === 'live') { focusIdx = j; break; }
      }
    }
    zones.push({
      type: 'grid',
      cols: COLS,
      items: items,
      idx: Math.max(0, focusIdx),
      select: function (i) {
        var game = tour.games[i];
        if (!game) return;
        self.close();
        self.app.watchGame(tour, game.id);
      }
    });

    this.timer = setInterval(function () { self.pollRound(); }, ROUND_POLL_MS);
    return zones;
  };

  Browse.prototype.renderPlayers = function (tour) {
    var self = this;
    var table = el('div', 'ptable');
    this.content.appendChild(table);
    var zone = {
      type: 'list',
      items: [],
      idx: 0,
      // OK on a player opens their card.
      select: function (i) {
        var p = tour.players && tour.players[i];
        if (p) self.openPlayer(tour, p);
      },
      // ◀ ▶ marks or unmarks a favourite player.
      adjust: function (i) {
        var p = tour.players && tour.players[i];
        if (!p) return;
        var on = LTV.toggleFavourite(p.name);
        var star = zone.items[i].querySelector('.p-star');
        if (star) star.textContent = on ? '★' : '';
        self.favGamesAt = 0;
        self.app.toast(on ? '★ ' + p.name + ' added to your players' : p.name + ' removed from your players');
      }
    };

    if (!tour.players) {
      table.appendChild(el('div', 'bempty', 'Loading players…'));
      LTV.loadStandings(tour, function () {
        if (self.isOpen && self.view === 'tour' && self.tour === tour && (tour.panel || 'boards') === 'players') {
          self.wantZone = CONTENT_ZONE;
          self.renderKeepFocus();
        }
      });
      return zone;
    }
    if (!tour.players.length) {
      table.appendChild(el('div', 'bempty', 'No players yet'));
      return zone;
    }

    var rich = tour.playersSource === 'lichess';
    var head = el('div', 'prow phead');
    addCells(head, ['#', 'Player', 'Fed', 'Rating', rich ? '±' : '', rich ? 'Perf' : '', 'Games', 'Points']);
    table.appendChild(head);

    for (var i = 0; i < tour.players.length; i++) {
      var p = tour.players[i];
      var row = el('div', 'prow');
      var diff = p.ratingDiff;
      addCells(row, [
        String(p.rank),
        null,
        p.fed,
        p.rating ? String(p.rating) : '',
        rich && diff ? (diff > 0 ? '+' + diff : '−' + Math.abs(diff)) : '',
        rich && p.performance ? String(p.performance) : '',
        String(p.played),
        LTV.formatScore(p.score)
      ]);
      var name = row.childNodes[1];
      name.appendChild(el('span', 'p-star', LTV.isFavourite(p.name) ? '★' : ''));
      if (p.title) name.appendChild(el('span', 'p-title', p.title));
      name.appendChild(document.createTextNode(p.name));
      if (rich && diff) row.childNodes[4].className += diff > 0 ? ' up' : ' down';
      table.appendChild(row);
      zone.items.push(row);
    }
    if (!rich) {
      table.appendChild(el('div', 'pnote', 'Points and games are counted from the published results.'));
    }
    // Keep the table fresh while it is on screen: redraw only when new
    // standings actually arrived (a cached answer comes back unchanged).
    var before = tour.playersAt;
    LTV.loadStandings(tour, function () {
      if (tour.playersAt !== before && self.isOpen && self.view === 'tour' && self.tour === tour &&
          (tour.panel || 'boards') === 'players') {
        self.renderKeepFocus();
      }
    });
    return zone;
  };

  var CELL_CLASSES = ['p-rank', 'p-name', 'p-fed', 'p-rating', 'p-diff', 'p-perf', 'p-played', 'p-score'];
  function addCells(row, values) {
    for (var i = 0; i < values.length; i++) {
      row.appendChild(el('span', CELL_CLASSES[i], values[i]));
    }
  }

  function shortTourName(tour) {
    // "Sunway Sitges 2026 | Group A" -> "Group A" when the group name is shown above.
    var n = tour.tourName || '';
    var bar = n.lastIndexOf('|');
    return bar > 0 ? n.substring(bar + 1).replace(/^\s+/, '') : n;
  }

  function labelled(label, node) {
    var wrap = el('div', 'labelled');
    wrap.appendChild(el('div', 'labelled-label', label));
    wrap.appendChild(node);
    return wrap;
  }

  function indexOfId(arr, id) {
    for (var i = 0; i < arr.length; i++) if (arr[i].id === id) return i;
    return 0;
  }

  Browse.prototype.fillGameCards = function () {
    var tour = this.tour;
    var cards = this.gameCards || [];
    for (var i = 0; i < cards.length && i < tour.games.length; i++) {
      var g = tour.games[i];
      var c = cards[i];
      var ps = g.players || [];
      var clocks = LTV.broadcastClocks(g);
      setText(c.label, 'Board ' + (i + 1));
      var st = LTV.gameStatus(g);
      setRight(c, st === 'live' ? '● LIVE' : st, st === 'live');
      fillPlayer(c.top, bcPlayer(ps[1], clocks.black, clocks.live && clocks.turn === 'b'));
      fillPlayer(c.bottom, bcPlayer(ps[0], clocks.white, clocks.live && clocks.turn === 'w'));
      fillBoard(c, g.fen, g.lastMove, 'white');
    }
  };

  function bcPlayer(p, clock, active) {
    if (!p) return {};
    return {
      name: (LTV.isFavourite(p.name) ? '★ ' : '') + LTV.shortName(p.name),
      title: p.title || '',
      rating: p.rating || '',
      clock: clock,
      active: active
    };
  }

  // ---------------------------------------------------------------- Settings view

  Browse.prototype.renderSettings = function () {
    var self = this;
    sectionTitle(this.content, 'Settings', 'Settings', 'Analysis, watching and the look of the boards');
    var list = el('div', 'slist');
    this.content.appendChild(list);
    var rows = this.app.settingRows();
    var items = [];
    this.settingEls = [];
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].group) list.appendChild(el('div', 'eyebrow sgroup', rows[i].group));
      var row = el('div', 'srow');
      var main = el('div', 'srow-main');
      main.appendChild(el('div', 'srow-label', rows[i].label));
      main.appendChild(el('div', 'srow-hint', rows[i].hint || ''));
      var value = el('div', 'srow-value');
      value.appendChild(el('span', 'arrowkey', '◀'));
      var v = el('span', 'srow-v', rows[i].value);
      value.appendChild(v);
      value.appendChild(el('span', 'arrowkey', '▶'));
      row.appendChild(main);
      row.appendChild(value);
      list.appendChild(row);
      items.push(row);
      this.settingEls.push(v);
    }
    var refresh = function () {
      var now = self.app.settingRows();
      for (var k = 0; k < now.length; k++) setText(self.settingEls[k], now[k].value);
    };
    return [{
      type: 'list',
      items: items,
      idx: 0,
      adjust: function (i, dir) { self.app.adjustSetting(i, dir); refresh(); },
      select: function (i) { self.app.adjustSetting(i, 1); refresh(); }
    }];
  };

  // ---------------------------------------------------------------- Player card

  Browse.prototype.openPlayer = function (tour, p) {
    var self = this;
    var card = { tour: tour, p: p, info: null, fide: null };
    this.card = card;
    this.wantZone = 1;
    this.setView('player');
    if (!p.fideId) return;
    LTV.getJson(API + '/broadcast/' + tour.tourId + '/players/' + p.fideId, function (err, data) {
      if (self.card !== card) return;
      card.info = err ? false : data;
      if (self.isOpen && self.view === 'player') self.renderKeepFocus();
    });
    LTV.getJson(API + '/api/fide/player/' + p.fideId, function (err, data) {
      if (self.card !== card || err || !data) return;
      card.fide = data;
      if (self.isOpen && self.view === 'player') self.renderKeepFocus();
    });
  };

  Browse.prototype.renderPlayerCard = function () {
    var self = this;
    var card = this.card;
    var p = card.p, tour = card.tour, info = card.info || {}, fide = card.fide || {};
    var head = el('div', 'pcard');
    var photo = el('div', 'pphoto');
    if (fide.photo && fide.photo.medium) {
      var img = document.createElement('img');
      img.src = fide.photo.medium;
      img.alt = '';
      photo.appendChild(img);
    } else {
      photo.appendChild(el('span', 'pinitial', (p.name || '?').charAt(0)));
    }
    head.appendChild(photo);
    var main = el('div', 'pmain');
    main.appendChild(el('div', 'eyebrow', LTV.isFavourite(p.name) ? '★ Your player' : (tour.groupName || tour.tourName)));
    var name = el('h1', 'btitle');
    if (p.title) name.appendChild(el('span', 'p-title', p.title));
    name.appendChild(document.createTextNode(p.name));
    main.appendChild(name);
    var facts = [];
    if (p.fed || fide.federation) facts.push(p.fed || fide.federation);
    if (fide.year) facts.push('born ' + fide.year);
    if (p.fideId) facts.push('FIDE ' + p.fideId);
    main.appendChild(el('div', 'bsub', facts.join('  ·  ')));
    var stats = el('div', 'pstats');
    addStat(stats, 'Standard', fide.standard || p.rating || '–');
    if (fide.rapid) addStat(stats, 'Rapid', fide.rapid);
    if (fide.blitz) addStat(stats, 'Blitz', fide.blitz);
    addStat(stats, 'Rank', p.rank ? '#' + p.rank : '–');
    // Some events leave the score out of the standings: count it from the games.
    var score = p.score, played = p.played;
    if (info.games && info.games.length) {
      score = 0; played = 0;
      for (var gi = 0; gi < info.games.length; gi++) {
        var pts = info.games[gi].points;
        if (pts === undefined || pts === null) continue;
        played++;
        score += pts === '1/2' || pts === '½' ? 0.5 : parseFloat(pts) || 0;
      }
    }
    addStat(stats, 'Points', LTV.formatScore(score) + ' / ' + played);
    if (p.performance) addStat(stats, 'Performance', p.performance);
    if (p.ratingDiff) addStat(stats, 'Rating change', (p.ratingDiff > 0 ? '+' : '−') + Math.abs(p.ratingDiff));
    main.appendChild(stats);
    head.appendChild(main);
    this.content.appendChild(head);
    if (fide.photo && fide.photo.credit) this.content.appendChild(el('div', 'pnote', 'Photo: ' + fide.photo.credit));

    this.content.appendChild(el('div', 'eyebrow sgroup', 'Games in this tournament'));
    var list = el('div', 'blist');
    this.content.appendChild(list);
    var games = info.games || [];
    var zone = { type: 'list', items: [], idx: 0 };
    if (card.info === null && p.fideId) list.appendChild(el('div', 'bempty', 'Loading games…'));
    else if (!games.length) list.appendChild(el('div', 'bempty', 'No games yet'));
    var roundNames = {};
    for (var r = 0; r < tour.rounds.length; r++) roundNames[tour.rounds[r].id] = tour.rounds[r].name;
    for (var i = 0; i < games.length; i++) {
      var g = games[i];
      var row = el('div', 'brow');
      var m = el('div', 'brow-main');
      var opp = g.opponent || {};
      m.appendChild(el('div', 'brow-name', (g.color === 'black' ? '● vs ' : '○ vs ') +
        (opp.title ? opp.title + ' ' : '') + (opp.name || '?') + (opp.rating ? '  ' + opp.rating : '')));
      m.appendChild(el('div', 'brow-sub', (roundNames[g.round] || 'Round') + '  ·  ' + (g.color === 'black' ? 'Black' : 'White')));
      row.appendChild(m);
      var right = el('div', 'brow-right');
      var res = g.points === undefined || g.points === null ? 'In play' :
        (g.points === '1' || g.points === 1 ? 'Won' : g.points === '0' || g.points === 0 ? 'Lost' : 'Draw');
      right.appendChild(el('span', 'badge' + (res === '● LIVE' ? ' live' : ''), res));
      row.appendChild(right);
      list.appendChild(row);
      zone.items.push(row);
    }
    zone.select = function (i) {
      var g2 = games[i];
      if (g2) self.watchRoundGame(tour, g2.round, g2.id);
    };
    return [zone];
  };

  function addStat(parent, label, value) {
    var s = el('div', 'pstat');
    s.appendChild(el('div', 'pstat-v', String(value)));
    s.appendChild(el('div', 'pstat-l', label));
    parent.appendChild(s);
  }

  // Watch a game of any round of the tournament.
  Browse.prototype.watchRoundGame = function (tour, roundId, gameId) {
    var self = this;
    LTV.getJson(API + '/api/broadcast/-/-/' + roundId, function (err, data) {
      if (err || !data) return self.app.toast('Could not load that round');
      tour.roundId = roundId;
      tour.games = data.games || [];
      if (data.round) tour.roundName = data.round.name || tour.roundName;
      self.close();
      self.app.watchGame(tour, gameId);
    });
  };

  // ---------------------------------------------------------------- You (account)

  Browse.prototype.renderYou = function () {
    if (!LTV.account) return this.renderSignIn();
    var self = this;
    var me = LTV.account.username;
    sectionTitle(this.content, 'Your Lichess', me, 'Your game and the people you follow who are playing now');
    var zones = [];
    var grid = el('div', 'grid');
    this.content.appendChild(grid);
    var you = this.youData;
    var items = [];
    if (!you) grid.appendChild(el('div', 'bempty', 'Looking for live games…'));
    else if (!you.games.length) grid.appendChild(el('div', 'bempty', 'Nobody you follow is playing right now'));
    var games = you ? you.games : [];
    for (var i = 0; i < games.length; i++) {
      var c = makeCard();
      var g = games[i];
      var mine = g.who === me;
      setText(c.label, mine ? 'Your game' : g.who);
      var orientation = g.color || 'white';
      var top = orientation === 'white' ? 'black' : 'white';
      var players = g.game.players || {};
      var turn = (g.game.lastFen || '').split(' ')[1] === 'b' ? 'black' : 'white';
      var pt = lichessPlayer(players[top]); pt.active = turn === top;
      var pb = lichessPlayer(players[top === 'white' ? 'black' : 'white']); pb.active = turn !== top;
      fillPlayer(c.top, pt);
      fillPlayer(c.bottom, pb);
      var speed = g.game.clock ? Math.floor(g.game.clock.initial / 60) + '+' + g.game.clock.increment : g.game.speed;
      setRight(c, '● LIVE  ' + (speed || ''), true);
      fillBoard(c, g.game.lastFen, g.game.lastMove, orientation);
      grid.appendChild(c.el);
      items.push(c.el);
    }
    zones.push({
      type: 'grid', cols: COLS, items: items, idx: 0,
      select: function (k) {
        var g2 = games[k];
        if (!g2) return;
        self.close();
        self.app.watchLichessGame(g2.game.id, g2.who === me ? 'Your game' : g2.who + '’s game');
      }
    });

    var acct = el('div', 'blist');
    var out = el('div', 'brow');
    var om = el('div', 'brow-main');
    om.appendChild(el('div', 'brow-name', 'Sign out'));
    om.appendChild(el('div', 'brow-sub', 'Forget the Lichess account on this TV'));
    out.appendChild(om);
    acct.appendChild(el('div', 'eyebrow sgroup', 'Account'));
    acct.appendChild(out);
    this.content.appendChild(acct);
    zones.push({
      type: 'list', items: [out], idx: 0,
      select: function () {
        LTV.setAccount(null);
        self.youData = null;
        self.app.toast('Signed out');
        self.render();
      }
    });

    if (!you || Date.now() - you.at > YOU_TTL_MS) {
      this.loadYou(function () { if (self.isOpen && self.view === 'you') self.renderKeepFocus(); });
    }
    this.timer = setInterval(function () {
      self.loadYou(function () { if (self.isOpen && self.view === 'you') self.renderKeepFocus(); });
    }, YOU_TTL_MS);
    return zones;
  };

  function lichessPlayer(p) {
    if (!p) return {};
    var u = p.user || {};
    return { name: u.name || (p.aiLevel ? 'Stockfish level ' + p.aiLevel : 'Anonymous'), title: u.title || '', rating: p.rating || '' };
  }

  // Who is playing: you and the people you follow.
  Browse.prototype.loadYou = function (done) {
    var self = this;
    var me = LTV.account.username;
    LTV.authGet(API + '/api/rel/following', 'application/x-ndjson', function (err, text) {
      var ids = [me];
      var users = err ? [] : LTV.parseNdjson(text);
      for (var i = 0; i < users.length && ids.length < 100; i++) if (users[i].id || users[i].username) ids.push(users[i].username || users[i].id);
      LTV.getJson(API + '/api/users/status?withGameIds=true&ids=' + encodeURIComponent(ids.join(',')), function (err2, status) {
        var playing = [];
        for (var k = 0; !err2 && status && k < status.length; k++) {
          if (status[k].playingId) playing.push({ who: status[k].name, id: status[k].playingId });
        }
        if (!playing.length) { self.youData = { games: [], at: Date.now() }; return done(); }
        var gameIds = playing.map(function (x) { return x.id; });
        LTV.postNdjson(API + '/api/games/export/_ids?moves=false&lastFen=true&clocks=false&opening=false',
          gameIds.join(','), function (err3, games) {
            var byId = {};
            for (var j = 0; !err3 && games && j < games.length; j++) byId[games[j].id] = games[j];
            var list = [];
            for (var n = 0; n < playing.length; n++) {
              var g = byId[playing[n].id];
              if (!g || g.status !== 'started') continue;
              var who = playing[n].who.toLowerCase();
              var color = g.players && g.players.black && g.players.black.user && g.players.black.user.id === who ? 'black' : 'white';
              list.push({ who: playing[n].who, game: g, color: color });
            }
            // Your own game first.
            list.sort(function (a, b) { return (b.who === me ? 1 : 0) - (a.who === me ? 1 : 0); });
            self.youData = { games: list, at: Date.now() };
            done();
          });
      });
    });
  };

  // Sign in with a QR code: the phone approves on lichess.org and the small
  // helper on the Mac (npm run signin) hands the token to the TV.
  Browse.prototype.renderSignIn = function () {
    var self = this;
    sectionTitle(this.content, 'Your Lichess', 'Sign in', 'See your games and the people you follow who are playing');
    var box = el('div', 'signin');
    var qr = el('div', 'qr');
    var steps = el('div', 'signin-steps');
    box.appendChild(qr);
    box.appendChild(steps);
    this.content.appendChild(box);
    var helper = LTV.HELPER;
    if (!helper) {
      steps.appendChild(el('div', 'srow-label', 'Sign-in helper not set up'));
      steps.appendChild(el('div', 'srow-hint', 'Run “npm run deploy” on your Mac to set it up, then open this tab again.'));
      return [{ type: 'list', items: [], idx: 0 }];
    }
    if (!this.signinNonce) this.signinNonce = Math.random().toString(36).slice(2) + Date.now().toString(36);
    var url = helper + '/start?tv=' + this.signinNonce;
    if (window.qrcode) {
      var q = window.qrcode(0, 'M');
      q.addData(url);
      q.make();
      qr.innerHTML = q.createSvgTag({ cellSize: 8, margin: 2 });
    }
    var list = [
      ['1', 'On your Mac, run:  npm run signin', 'It starts a small sign-in helper on your home network'],
      ['2', 'Scan this code with your phone', 'The phone must be on the same Wi-Fi as the Mac'],
      ['3', 'Approve on lichess.org', 'The TV signs in by itself a few seconds later']
    ];
    for (var i = 0; i < list.length; i++) {
      var st = el('div', 'sstep');
      st.appendChild(el('span', 'sstep-n', list[i][0]));
      var t = el('div', 'sstep-t');
      t.appendChild(el('div', 'srow-label', list[i][1]));
      t.appendChild(el('div', 'srow-hint', list[i][2]));
      st.appendChild(t);
      steps.appendChild(st);
    }
    steps.appendChild(el('div', 'pnote', 'Or open ' + url + ' in a browser on the Mac. Only read access is asked for: who you follow.'));
    var nonce = this.signinNonce;
    this.timer = setInterval(function () {
      var xhr = new XMLHttpRequest();
      xhr.open('GET', helper + '/token?tv=' + nonce, true);
      xhr.onreadystatechange = function () {
        if (xhr.readyState !== 4 || xhr.status !== 200) return;
        var r;
        try { r = JSON.parse(xhr.responseText); } catch (e) { return; }
        if (!r || !r.token) return;
        LTV.setAccount({ token: r.token, username: r.username });
        self.signinNonce = null;
        self.youData = null;
        self.app.toast('Signed in as ' + r.username);
        if (self.isOpen && self.view === 'you') { self.stopTimer(); self.render(); }
      };
      xhr.send();
    }, 2500);
    return [{ type: 'list', items: [], idx: 0 }];
  };

  // ---------------------------------------------------------------- Puzzles

  Browse.prototype.renderPuzzles = function () {
    var self = this;
    sectionTitle(this.content, 'Puzzles', 'Train with the remote', 'Arrows move the cursor, OK picks a piece and its square, CH + for a hint');
    var list = el('div', 'blist');
    this.content.appendChild(list);
    var rows = [
      { kind: 'daily', name: 'Daily puzzle', sub: 'The puzzle of the day on Lichess' },
      { kind: 'next', name: 'Random puzzle', sub: 'A new puzzle each time; OK after solving gives another' }
    ];
    var items = [];
    for (var i = 0; i < rows.length; i++) {
      var row = el('div', 'brow');
      var m = el('div', 'brow-main');
      m.appendChild(el('div', 'brow-name', rows[i].name));
      m.appendChild(el('div', 'brow-sub', rows[i].sub));
      row.appendChild(m);
      list.appendChild(row);
      items.push(row);
    }
    return [{ type: 'list', items: items, idx: 0, select: function (k) { self.app.openPuzzle(rows[k].kind); } }];
  };

  // ---------------------------------------------------------------- focus

  Browse.prototype.applyFocus = function () {
    var old = this.root.querySelectorAll('.focus');
    for (var i = 0; i < old.length; i++) old[i].className = old[i].className.replace(/\s*\bfocus\b/g, '');
    var z = this.zones[this.zone];
    if (!z || !z.items.length) return;
    if (z.idx >= z.items.length) z.idx = z.items.length - 1;
    if (z.idx < 0) z.idx = 0;
    var item = z.items[z.idx];
    item.className += ' focus';
    this.reveal(item);
  };

  // Scroll the page (and a horizontal chip row) so the item is visible.
  Browse.prototype.reveal = function (item) {
    var parent = item.parentNode;
    if (parent && parent.className.indexOf('scroll-x') !== -1) {
      var left = item.offsetLeft - parent.offsetLeft;
      if (left < parent.scrollLeft) parent.scrollLeft = left - 16;
      else if (left + item.offsetWidth > parent.scrollLeft + parent.clientWidth) {
        parent.scrollLeft = left + item.offsetWidth - parent.clientWidth + 16;
      }
    }
    if (this.zone === 0) return;
    var box = this.scroller.getBoundingClientRect();
    var r = item.getBoundingClientRect();
    var margin = 32;
    if (r.top < box.top + margin) this.scroller.scrollTop -= (box.top + margin - r.top);
    else if (r.bottom > box.bottom - margin) this.scroller.scrollTop += (r.bottom - box.bottom + margin);
    if (this.zone === 1 && this.zones[1].idx < (this.zones[1].cols || 1)) this.scroller.scrollTop = 0;
  };

  Browse.prototype.moveZone = function (dir) {
    var z = this.zone + dir;
    while (z >= 0 && z < this.zones.length && !this.zones[z].items.length) z += dir;
    if (z < 0 || z >= this.zones.length) return;
    var from = this.zones[this.zone];
    var to = this.zones[z];
    // Entering a grid from above lands on its first row in the same column.
    if (to.type === 'grid' && dir > 0 && from.type === 'grid') to.idx = Math.min(from.idx % (from.cols || 1), to.items.length - 1);
    this.zone = z;
    this.applyFocus();
  };

  // Returns true when the key was used.
  Browse.prototype.key = function (k) {
    var z = this.zones[this.zone];
    if (!z) return false;
    var n = z.items.length;
    var cols = z.type === 'grid' ? z.cols : 1;

    if (k === KEY.BACK || k === KEY.ESC || k === KEY.BACKSPACE) {
      if (this.view === 'player') { this.wantZone = CONTENT_ZONE; this.setView('tour'); }
      else if (this.view === 'tour') this.setView('broadcasts');
      else if (this.fromGame) this.app.closeBrowse();
      else this.app.exitApp();
      return true;
    }
    if (k === KEY.RED || k === KEY.T) { this.setView('tv'); return true; }
    if (k === KEY.YELLOW || k === KEY.B) { this.setView('broadcasts'); return true; }
    if (k === KEY.BLUE || k === KEY.S) { this.setView('settings'); return true; }

    if (k === KEY.UP) {
      if (z.type === 'grid' && z.idx - cols >= 0) { z.idx -= cols; this.applyFocus(); }
      else if (z.type === 'list' && z.idx > 0) { z.idx--; this.applyFocus(); }
      else this.moveZone(-1);
      return true;
    }
    if (k === KEY.DOWN) {
      if (z.type === 'grid' && z.idx + cols < n) { z.idx += cols; this.applyFocus(); }
      else if (z.type === 'grid' && Math.floor(z.idx / cols) < Math.floor((n - 1) / cols)) { z.idx = n - 1; this.applyFocus(); }
      else if (z.type === 'list' && z.idx < n - 1) { z.idx++; this.applyFocus(); }
      else this.moveZone(1);
      return true;
    }
    if (k === KEY.CH_DOWN || k === KEY.CH_UP) {
      var step = (z.type === 'grid' ? cols * 2 : 6) * (k === KEY.CH_DOWN ? 1 : -1);
      z.idx = Math.max(0, Math.min(n - 1, z.idx + step));
      this.applyFocus();
      return true;
    }
    if (k === KEY.LEFT || k === KEY.RIGHT) {
      var d = k === KEY.RIGHT ? 1 : -1;
      if (z.adjust) { z.adjust(z.idx, d); return true; }
      var next = z.idx + d;
      if (next < 0 || next >= n) return true;
      z.idx = next;
      if (z.move) z.move(next); else this.applyFocus();
      return true;
    }
    if (k === KEY.ENTER) {
      if (z.select) z.select(z.idx);
      return true;
    }
    return false;
  };

  // Magic Remote pointer: click any focusable item.
  Browse.prototype.click = function (target) {
    var t = target;
    while (t && t !== this.root) {
      if (t.getAttribute && t.getAttribute('data-zone') !== null) {
        var zi = parseInt(t.getAttribute('data-zone'), 10);
        var ii = parseInt(t.getAttribute('data-idx'), 10);
        var z = this.zones[zi];
        if (z && z.items[ii] === t) {
          this.zone = zi;
          z.idx = ii;
          this.applyFocus();
          if (z.select) z.select(ii);
        }
        return;
      }
      t = t.parentNode;
    }
  };

  Browse.CONTENT_ZONE = CONTENT_ZONE;
  LTV.Browse = Browse;
})();
