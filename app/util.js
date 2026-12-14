/*
 * Shared constants and helpers. Plain ES5 for old TVs.
 */
(function () {
  'use strict';

  var LTV = window.LTV = window.LTV || {};

  LTV.API = 'https://lichess.org';

  LTV.CHANNELS = [
    { key: 'best',          label: 'Top Rated' },
    { key: 'bullet',        label: 'Bullet' },
    { key: 'blitz',         label: 'Blitz' },
    { key: 'rapid',         label: 'Rapid' },
    { key: 'classical',     label: 'Classical' },
    { key: 'ultraBullet',   label: 'UltraBullet' },
    { key: 'chess960',      label: 'Chess960' },
    { key: 'crazyhouse',    label: 'Crazyhouse' },
    { key: 'kingOfTheHill', label: 'King of the Hill' },
    { key: 'threeCheck',    label: 'Three-check' },
    { key: 'antichess',     label: 'Antichess' },
    { key: 'atomic',        label: 'Atomic' },
    { key: 'horde',         label: 'Horde' },
    { key: 'racingKings',   label: 'Racing Kings' },
    { key: 'bot',           label: 'Bot' },
    { key: 'computer',      label: 'Computer' }
  ];

  // Channels whose rules standard Stockfish does not play.
  LTV.VARIANTS = {
    crazyhouse: 1, kingOfTheHill: 1, threeCheck: 1, antichess: 1,
    atomic: 1, horde: 1, racingKings: 1
  };

  // When the engine stops searching a position.
  LTV.LIMITS = [
    { key: 'd16', label: 'Depth 16',   go: 'go depth 16' },
    { key: 'd20', label: 'Depth 20',   go: 'go depth 20' },
    { key: 'd24', label: 'Depth 24',   go: 'go depth 24' },
    { key: 'd30', label: 'Depth 30',   go: 'go depth 30' },
    { key: 'd40', label: 'Depth 40',   go: 'go depth 40' },
    { key: 't5',  label: '5 seconds',  go: 'go movetime 5000' },
    { key: 't10', label: '10 seconds', go: 'go movetime 10000' },
    { key: 't30', label: '30 seconds', go: 'go movetime 30000' },
    { key: 't60', label: '1 minute',   go: 'go movetime 60000' },
    { key: 'inf', label: 'Never (keep thinking)', go: 'go infinite' }
  ];

  LTV.KEY = {
    LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, ENTER: 13,
    BACK: 461, ESC: 27, BACKSPACE: 8,
    CH_UP: 33, CH_DOWN: 34,
    RED: 403, GREEN: 404, YELLOW: 405, BLUE: 406,
    A: 65, B: 66, S: 83, T: 84
  };

  LTV.$ = function (id) { return document.getElementById(id); };

  LTV.setText = function (id, text) {
    var el = typeof id === 'string' ? LTV.$(id) : id;
    if (el && el.textContent !== text) el.textContent = text;
  };

  LTV.setClass = function (id, cls) {
    var el = typeof id === 'string' ? LTV.$(id) : id;
    if (el && el.className !== cls) el.className = cls;
  };

  LTV.el = function (tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  };

  LTV.loadPref = function (name, fallback) {
    try {
      var v = window.localStorage.getItem(name);
      return v === null ? fallback : v;
    } catch (e) { return fallback; }
  };

  LTV.savePref = function (name, value) {
    try { window.localStorage.setItem(name, String(value)); } catch (e) { /* ignore */ }
  };

  function request(method, url, body, accept, done) {
    var xhr = new XMLHttpRequest();
    xhr.open(method, url, true);
    xhr.setRequestHeader('Accept', accept);
    if (body !== null) xhr.setRequestHeader('Content-Type', 'text/plain');
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4) return;
      if (xhr.status !== 200) return done(new Error('HTTP ' + xhr.status), null);
      done(null, xhr.responseText);
    };
    xhr.send(body);
    return xhr;
  }

  LTV.getJson = function (url, done) {
    return request('GET', url, null, 'application/json', function (err, text) {
      if (err) return done(err, null);
      var data;
      try { data = JSON.parse(text); } catch (e) { return done(e, null); }
      done(null, data);
    });
  };

  // POST a text body and parse an NDJSON answer into an array.
  LTV.postNdjson = function (url, body, done) {
    return request('POST', url, body, 'application/x-ndjson', function (err, text) {
      if (err) return done(err, null);
      var out = [];
      var lines = text.split('\n');
      for (var i = 0; i < lines.length; i++) {
        if (!lines[i]) continue;
        try { out.push(JSON.parse(lines[i])); } catch (e) { /* skip */ }
      }
      done(null, out);
    });
  };

  LTV.formatClock = function (secs) {
    if (secs === null || secs === undefined || isNaN(secs)) return '–:––';
    if (secs < 0) secs = 0;
    if (secs < 10) return '0:0' + (Math.floor(secs * 10) / 10).toFixed(1);
    var s = Math.floor(secs);
    var h = Math.floor(s / 3600);
    var m = Math.floor((s % 3600) / 60);
    var r = s % 60;
    var mm = h > 0 && m < 10 ? '0' + m : String(m);
    return (h > 0 ? h + ':' : '') + mm + ':' + (r < 10 ? '0' + r : r);
  };

  // Score text and White's share (-1..1) from an engine line, whose score is
  // given from the side to move.
  LTV.scoreOf = function (line, turn) {
    var sign = turn === 'w' ? 1 : -1;
    if (line.mate !== undefined) {
      if (line.mate === 0) return { text: '#', white: -sign };
      var m = line.mate * sign;
      return { text: (m > 0 ? '#' : '#-') + Math.abs(m), white: m > 0 ? 1 : -1 };
    }
    var cp = line.cp * sign;
    return {
      text: (cp > 0 ? '+' : cp < 0 ? '−' : '') + (Math.abs(cp) / 100).toFixed(1),
      white: 2 / (1 + Math.exp(-0.00368208 * cp)) - 1   // Lichess win-chance curve
    };
  };

  // Broadcast helpers ---------------------------------------------------

  // "Carlsen, Magnus" -> "Carlsen"; keeps other names as they are.
  LTV.shortName = function (n) {
    n = n || '?';
    var comma = n.indexOf(',');
    return comma > 0 ? n.substring(0, comma) : n;
  };

  LTV.gameStatus = function (g) {
    if (!g.status || g.status === '*') return g.lastMove ? 'live' : 'not started';
    return g.status.replace('1/2-1/2', '½–½').replace('½-½', '½–½');
  };

  // Seconds left for each side of a broadcast game, counting the time the
  // side to move has used since the last move.
  LTV.broadcastClocks = function (g) {
    var ps = g.players || [];
    var w = ps[0] && ps[0].clock !== undefined ? ps[0].clock / 100 : null;
    var b = ps[1] && ps[1].clock !== undefined ? ps[1].clock / 100 : null;
    var turn = (g.fen || '').split(' ')[1] === 'b' ? 'b' : 'w';
    var live = (!g.status || g.status === '*') && !!g.lastMove;
    if (live && g.thinkTime) {
      if (turn === 'w' && w !== null) w -= g.thinkTime;
      if (turn === 'b' && b !== null) b -= g.thinkTime;
    }
    return { white: w, black: b, turn: turn, live: live };
  };
})();

// ---------------------------------------------------------------- standings
(function () {
  'use strict';

  var LTV = window.LTV;
  var STANDINGS_TTL_MS = 60000;

  // 1.5 -> "1½", 0.5 -> "½", 2 -> "2"
  LTV.formatScore = function (n) {
    if (n === null || n === undefined || isNaN(n)) return '';
    var whole = Math.floor(n);
    var half = n - whole >= 0.5;
    if (!half) return String(whole);
    return (whole ? String(whole) : '') + '½';
  };

  // Standings computed from the tournament's PGN, used when the official
  // players list cannot be read (it does not allow cross-site requests).
  function standingsFromPgn(text) {
    var games = [];
    var cur = null;
    var re = /\[(\w+) "([^"]*)"\]/g;
    var m;
    while ((m = re.exec(text)) !== null) {
      if (m[1] === 'Event') {
        if (cur) games.push(cur);
        cur = {};
      }
      if (cur) cur[m[1]] = m[2];
    }
    if (cur) games.push(cur);

    var byName = {};
    function player(side, g) {
      var name = g[side];
      if (!name) return null;
      var p = byName[name];
      if (!p) p = byName[name] = { name: name, score: 0, played: 0 };
      if (g[side + 'Title']) p.title = g[side + 'Title'];
      if (g[side + 'Elo']) p.rating = parseInt(g[side + 'Elo'], 10) || p.rating;
      if (g[side + 'Fed']) p.fed = g[side + 'Fed'];
      if (g[side + 'FideId']) p.fideId = parseInt(g[side + 'FideId'], 10);
      return p;
    }
    for (var i = 0; i < games.length; i++) {
      var g = games[i];
      var w = player('White', g);
      var b = player('Black', g);
      if (!w || !b) continue;
      var r = g.Result;
      if (r === '1-0') { w.score += 1; }
      else if (r === '0-1') { b.score += 1; }
      else if (r === '1/2-1/2' || r === '½-½') { w.score += 0.5; b.score += 0.5; }
      else continue;   // still playing
      w.played++;
      b.played++;
    }
    var list = [];
    for (var n in byName) if (byName.hasOwnProperty(n)) list.push(byName[n]);
    list.sort(function (x, y) { return (y.score - x.score) || ((y.rating || 0) - (x.rating || 0)); });
    for (var k = 0; k < list.length; k++) list[k].rank = k + 1;
    return list;
  }

  function normalise(list) {
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var p = list[i];
      var perf = p.performances && p.performances.standard ? p.performances.standard.rating : p.performance;
      var diff = p.ratingDiffs && p.ratingDiffs.standard !== undefined ? p.ratingDiffs.standard : p.ratingDiff;
      out.push({
        rank: p.rank || i + 1,
        name: p.name,
        fideId: p.fideId || null,
        title: p.title || '',
        rating: p.rating || '',
        fed: p.fed || '',
        score: p.score || 0,
        played: p.played || 0,
        ratingDiff: diff,
        performance: perf
      });
    }
    return out;
  }

  // Loads tour.players (sorted standings) and tour.standings (by name).
  // Calls done() when finished, whether it worked or not.
  LTV.loadStandings = function (tour, done, force) {
    if (!force && tour.players && Date.now() - (tour.playersAt || 0) < STANDINGS_TTL_MS) return done();
    function store(list, source) {
      tour.players = normalise(list);
      tour.playersSource = source;
      tour.playersAt = Date.now();
      tour.standings = {};
      for (var i = 0; i < tour.players.length; i++) tour.standings[tour.players[i].name] = tour.players[i];
      done();
    }
    function fromPgn() {
      var xhr = new XMLHttpRequest();
      xhr.open('GET', LTV.API + '/api/broadcast/' + tour.tourId + '.pgn', true);
      xhr.onreadystatechange = function () {
        if (xhr.readyState !== 4) return;
        if (xhr.status !== 200) {
          if (!tour.players) tour.players = [];
          return done();
        }
        store(standingsFromPgn(xhr.responseText), 'pgn');
      };
      xhr.send();
    }
    LTV.getJson(LTV.API + '/broadcast/' + tour.tourId + '/players', function (err, data) {
      if (!err && data && data.length !== undefined) store(data, 'lichess');
      else fromPgn();
    });
  };
})();

// ---------------------------------------------------------------- shared data
(function () {
  'use strict';

  var LTV = window.LTV;

  // The game on every TV channel, with its position.
  // done(err, channels, gamesById); channels is /api/tv/channels as is.
  LTV.fetchTvBoards = function (done) {
    LTV.getJson(LTV.API + '/api/tv/channels', function (err, channels) {
      if (err || !channels) return done(err || new Error('no channels'));
      var ids = [];
      for (var k in channels) {
        if (channels.hasOwnProperty(k) && channels[k].gameId && ids.indexOf(channels[k].gameId) < 0) {
          ids.push(channels[k].gameId);
        }
      }
      if (!ids.length) return done(null, channels, {});
      LTV.postNdjson(LTV.API + '/api/games/export/_ids?moves=false&lastFen=true&clocks=false&opening=false',
        ids.join(','), function (err2, games) {
          if (err2) return done(err2);
          var byId = {};
          for (var i = 0; i < (games || []).length; i++) byId[games[i].id] = games[i];
          done(null, channels, byId);
        });
    });
  };

  // ---- favourite players (broadcast names, e.g. "Carlsen, Magnus")

  var favs = null;

  function loadFavs() {
    if (favs) return favs;
    favs = {};
    try {
      var list = JSON.parse(LTV.loadPref('favourites', '[]')) || [];
      for (var i = 0; i < list.length; i++) favs[list[i]] = true;
    } catch (e) { /* ignore */ }
    return favs;
  }

  LTV.isFavourite = function (name) {
    return !!(name && loadFavs()[name]);
  };

  LTV.favouriteNames = function () {
    var out = [];
    var f = loadFavs();
    for (var n in f) if (f.hasOwnProperty(n)) out.push(n);
    return out;
  };

  // Returns the new state (true = now a favourite).
  LTV.toggleFavourite = function (name) {
    var f = loadFavs();
    if (f[name]) delete f[name]; else f[name] = true;
    LTV.savePref('favourites', JSON.stringify(LTV.favouriteNames()));
    return !!f[name];
  };

  // "★ " in front of favourite players.
  LTV.starName = function (name) {
    return LTV.isFavourite(name) ? '★ ' + name : name;
  };
})();

// ---------------------------------------------------------------- themes
(function () {
  'use strict';

  var LTV = window.LTV;

  // Board colours: light and dark squares, and the same for the last move.
  LTV.BOARD_THEMES = [
    { key: 'brown',  label: 'Brown',  light: '#f0d9b5', dark: '#b58863', lastLight: '#cdd26a', lastDark: '#aaa23a' },
    { key: 'blue',   label: 'Blue',   light: '#dee3e6', dark: '#8ca2ad', lastLight: '#c3d887', lastDark: '#92b166' },
    { key: 'green',  label: 'Green',  light: '#ffffdd', dark: '#86a666', lastLight: '#e4e47c', lastDark: '#a8b04a' },
    { key: 'grey',   label: 'Grey',   light: '#dcdcdc', dark: '#a0a0a0', lastLight: '#d4d47a', lastDark: '#aeae52' },
    { key: 'purple', label: 'Purple', light: '#e8dff2', dark: '#9b80b8', lastLight: '#d8d07a', lastDark: '#b0a050' },
    { key: 'coral',  label: 'Coral',  light: '#f3e0d4', dark: '#c78f74', lastLight: '#dcd27a', lastDark: '#b5a44c' }
  ];

  LTV.PIECE_SETS = [
    { key: 'cburnett', label: 'Classic' },
    { key: 'merida', label: 'Merida' },
    { key: 'alpha', label: 'Alpha' },
    { key: 'california', label: 'California' },
    { key: 'maestro', label: 'Maestro' },
    { key: 'staunty', label: 'Staunty' },
    { key: 'kosal', label: 'Kosal' },
    { key: 'fresca', label: 'Fresca' },
    { key: 'cardinal', label: 'Cardinal' },
    { key: 'pixel', label: 'Pixel' },
    { key: 'letter', label: 'Letters' }
  ];

  LTV.findByKey = function (list, key) {
    for (var i = 0; i < list.length; i++) if (list[i].key === key) return list[i];
    return list[0];
  };

  // The small boards' squares are an SVG background, so the colours are
  // written into a style element.
  function miniBackground(t) {
    var path = '';
    for (var y = 0; y < 8; y++) for (var x = 0; x < 8; x++) {
      if ((x + y) % 2 === 1) path += 'M' + x + ' ' + y + 'h1v1h-1z';
    }
    var svg = "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 8 8' shape-rendering='crispEdges'>" +
      "<rect width='8' height='8' fill='" + t.light + "'/><path fill='" + t.dark + "' d='" + path + "'/></svg>";
    return 'url("data:image/svg+xml;utf8,' + svg.replace(/#/g, '%23') + '")';
  }

  LTV.applyTheme = function (boardKey, pieceSet, largeText) {
    var t = LTV.findByKey(LTV.BOARD_THEMES, boardKey);
    LTV.pieceSet = LTV.findByKey(LTV.PIECE_SETS, pieceSet).key;
    var css =
      '.sq.light{background-color:' + t.light + '}' +
      '.sq.dark{background-color:' + t.dark + '}' +
      '.sq.light.last{background-color:' + t.lastLight + '}' +
      '.sq.dark.last{background-color:' + t.lastDark + '}' +
      '.light .coord{color:' + t.dark + '}' +
      '.dark .coord{color:' + t.light + '}' +
      '.mini{background-image:' + miniBackground(t) + '}';
    var style = document.getElementById('theme-style');
    if (!style) {
      style = document.createElement('style');
      style.id = 'theme-style';
      document.head.appendChild(style);
    }
    style.textContent = css;
    document.body.className = largeText ? 'large' : '';
  };
})();

// ---------------------------------------------------------------- account
(function () {
  'use strict';

  var LTV = window.LTV;

  // { token, username } once signed in (see tools/signin.js).
  function load() {
    try { return JSON.parse(LTV.loadPref('account', 'null')); } catch (e) { return null; }
  }
  LTV.account = load();

  LTV.setAccount = function (acc) {
    LTV.account = acc;
    LTV.savePref('account', JSON.stringify(acc));
    if (!acc) { try { window.localStorage.removeItem('account'); } catch (e) { /* ignore */ } }
  };

  // GET with the account's token. done(err, text)
  LTV.authGet = function (url, accept, done) {
    var xhr = new XMLHttpRequest();
    xhr.open('GET', url, true);
    xhr.setRequestHeader('Accept', accept || 'application/json');
    if (LTV.account && LTV.account.token) xhr.setRequestHeader('Authorization', 'Bearer ' + LTV.account.token);
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4) return;
      if (xhr.status === 401) LTV.setAccount(null);   // token revoked
      if (xhr.status !== 200) return done(new Error('HTTP ' + xhr.status), null);
      done(null, xhr.responseText);
    };
    xhr.send();
  };

  LTV.parseNdjson = function (text) {
    var out = [];
    var lines = (text || '').split('\n');
    for (var i = 0; i < lines.length; i++) {
      if (!lines[i]) continue;
      try { out.push(JSON.parse(lines[i])); } catch (e) { /* skip */ }
    }
    return out;
  };
})();
