/*
 * Lichess TV for LG webOS: the watch screen (one big board) plus wiring for
 * the Browse screen (browse.js) and Stockfish analysis (engine.js).
 *
 * Written in plain ES5 with XMLHttpRequest so it also runs on older LG TVs.
 *
 * Public Lichess API used (no account or token needed):
 *   GET /api/tv/feed, /api/tv/{channel}/feed   NDJSON stream of a TV game
 *   GET /api/broadcast/-/-/{roundId}            games of a broadcast round
 *   GET /game/export/{id}, /api/study/{round}/{game}.pgn   moves of a game
 *   GET /api/cloud-eval                          stored deep evaluations
 */
(function () {
  'use strict';

  var LTV = window.LTV;
  var $ = LTV.$, setText = LTV.setText, setClass = LTV.setClass;
  var KEY = LTV.KEY, API = LTV.API, CHANNELS = LTV.CHANNELS;

  var BOARD_SIZE = 952;
  var MAX_STREAM_CHARS = 2000000;  // reconnect before the buffer grows too big
  var STALL_MS = 45000;            // reconnect if the TV feed goes quiet this long
  var ROUND_POLL_MS = 7000;        // how often to refresh a broadcast round
  var LOW_TIME = 20;               // seconds; clock turns red below this

  var VALUES = { P: 1, N: 3, B: 3, R: 5, Q: 9, K: 0 };

  // ---------------------------------------------------------------- state

  var state = {
    mode: 'tv',                 // 'tv' or 'broadcast'
    channel: loadChannel(),
    tour: null,                 // broadcast context shared with browse.js
    gameId: null,
    orientation: 'white',
    players: { white: null, black: null },
    fen: null,
    lastMove: null,
    result: '',
    clock: { white: null, black: null, turn: 'w', at: 0, ticking: false },
    engineStatus: '',
    live: { fen: null, lm: null },  // latest position of the game
    viewPly: null,              // ply shown while replaying; null = live
    watching: false,
    settings: {
      analysis: LTV.loadPref('analysis', 'off') === 'on',
      lines: parseInt(LTV.loadPref('analysisLines', '1'), 10) || 1,
      limit: LTV.loadPref('analysisLimit', 'd24'),
      cloud: LTV.loadPref('cloud', 'on') === 'on',
      sounds: LTV.loadPref('sounds', 'on') === 'on',
      rotate: parseInt(LTV.loadPref('rotate', '0'), 10) || 0,
      alerts: LTV.loadPref('alerts', 'on') === 'on',
      pip: LTV.loadPref('pip', 'off'),            // off | previous | favourite
      timeChart: LTV.loadPref('timeChart', 'on') === 'on',
      boardTheme: LTV.loadPref('boardTheme', 'brown'),
      pieceSet: LTV.loadPref('pieceSet', 'cburnett'),
      large: LTV.loadPref('largeText', 'off') === 'on'
    }
  };

  var ROTATE_CHOICES = [0, 30, 60, 120, 300];   // seconds; 0 = off

  var board = null;
  var engine = null;
  var browse = null;
  var stream = null;
  var retryTimer = null;
  var pollTimer = null;
  var toastTimer = null;
  var pvRows = [];
  var quad = null;
  var history = new LTV.GameHistory();
  var moveList = null;
  var graph = null;
  var evals = {};              // boardKey -> White's share (-1..1), for the graph
  var liveTail = [];           // TV positions not yet joined to the move list
  var historyTimer = null;
  var historyLoading = false;
  var cloudCache = {};         // boardKey -> cloud result, or false when none
  var cloudBlockedUntil = 0;
  var cloudPending = null;
  var rotateAt = Date.now();
  var timeChart = null;
  var pip = null;
  var puzzle = null;
  var quietUntil = 0;          // no move sounds while a game stream catches up
  var burstTimer = null;
  var lastStreamMsg = 0;
  var alertState = {};         // gameId -> { fen, status, share, text }
  var alertQueue = [];
  var alertShown = null;       // { tour, gameId } while an alert is on screen
  var alertTimer = null;
  var previousWatch = null;    // what was on screen before the current game

  function loadChannel() {
    var saved = LTV.loadPref('channel', 'best');
    for (var i = 0; i < CHANNELS.length; i++) {
      if (CHANNELS[i].key === saved) return i;
    }
    return 0;
  }

  function limitOf(key) {
    for (var i = 0; i < LTV.LIMITS.length; i++) if (LTV.LIMITS[i].key === key) return LTV.LIMITS[i];
    return LTV.LIMITS[2];
  }

  function turnOf(fen) {
    return (fen || '').split(' ')[1] === 'b' ? 'b' : 'w';
  }

  function topColor() {
    return state.orientation === 'white' ? 'black' : 'white';
  }

  function showToast(text) {
    var t = $('toast');
    t.textContent = text;
    t.className = '';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.className = 'hidden'; }, 1800);
  }

  // ---------------------------------------------------------------- game display
  // Both sources (TV and broadcasts) feed positions through these functions.

  // players: { white: {name, title, rating, extra}, black: {...} }
  function showPlayers(players) {
    state.players = players;
    var top = topColor();
    renderPlayer('top', players[top]);
    renderPlayer('bottom', players[top === 'white' ? 'black' : 'white']);
  }

  function renderPlayer(slot, p) {
    p = p || {};
    setText('name-' + slot, p.name || '');
    setText('title-' + slot, p.title || '');
    var meta = [];
    if (p.rating) meta.push(String(p.rating));
    if (p.extra) meta.push(p.extra);
    setText('rating-' + slot, meta.join('  ·  '));
  }

  function setOrientation(o) {
    if (o === state.orientation) return;
    state.orientation = o;
    board.setOrientation(o);
    showPlayers(state.players);
    updateEvalBar();
  }

  // A new position from the game's source (TV feed or broadcast poll).
  function setLive(fen, lastMove) {
    var prev = state.live.fen;
    state.live = { fen: fen, lm: lastMove || null };
    if (prev && LTV.boardKey(prev) !== LTV.boardKey(fen)) moveSound(prev, fen);
    if (state.viewPly === null) display(fen, lastMove);
    else renderMoves();
  }

  // Show a position on the board (the live one or one being replayed).
  function display(fen, lastMove) {
    var changed = fen !== state.fen;
    state.fen = fen;
    state.lastMove = lastMove || null;
    var pos = board.render(fen, state.lastMove);
    renderMaterial(pos);
    if (changed) {
      board.setArrows([]);
      runAnalysis();
    }
    renderMoves();
  }

  function renderMaterial(pos) {
    var diff = 0;
    for (var name in pos) {
      if (!pos.hasOwnProperty(name)) continue;
      var v = VALUES[pos[name].charAt(1)] || 0;
      diff += pos[name].charAt(0) === 'w' ? v : -v;
    }
    var topAdv = topColor() === 'white' ? diff : -diff;
    setText('material-top', topAdv > 0 ? '+' + topAdv : '');
    setText('material-bottom', topAdv < 0 ? '+' + (-topAdv) : '');
  }

  function setClock(white, black, turn, ticking) {
    state.clock.white = white;
    state.clock.black = black;
    state.clock.turn = turn;
    state.clock.at = Date.now();
    state.clock.ticking = !!ticking && white !== null && white !== undefined;
    renderClocks();
  }

  function currentSeconds(color) {
    var base = state.clock[color];
    if (base === null || base === undefined) return null;
    var running = state.clock.ticking && state.clock.turn === color.charAt(0);
    return running ? base - (Date.now() - state.clock.at) / 1000 : base;
  }

  function renderClocks() {
    var top = topColor();
    renderClock('clock-top', top);
    renderClock('clock-bottom', top === 'white' ? 'black' : 'white');
  }

  function renderClock(id, color) {
    var secs = currentSeconds(color);
    setText(id, LTV.formatClock(secs));
    var active = state.fen && !state.result && state.clock.turn === color.charAt(0);
    var low = active && secs !== null && secs < LOW_TIME;
    setClass(id, 'clock' + (active ? ' running' : '') + (low ? ' low' : ''));
    setClass($(id).parentNode, 'player' + (active ? ' active' : '') + (low ? ' low' : ''));
  }

  function setResult(result) {
    var was = state.result;
    state.result = result || '';
    setText('status', state.result ? resultText(state.result) : '');
    // Only for a game that ended while it was being watched.
    if (state.result && !was && state.sawMove) soundOnce('end');
  }

  function resultText(r) {
    if (r === '1-0') return '1–0 · White wins';
    if (r === '0-1') return '0–1 · Black wins';
    if (r === '½-½' || r === '1/2-1/2') return '½–½ · Draw';
    return r;
  }

  function clearGame() {
    disconnectTv();
    stopPolling();
    state.fen = null;
    state.lastMove = null;
    state.result = '';
    state.live = { fen: null, lm: null };
    state.viewPly = null;
    state.sawMove = false;
    history.reset(null);
    liveTail = [];
    clearTimeout(historyTimer);
    historyLoading = false;
    evals = {};
    updateReplay();
    board.clear();
    showPlayers({ white: null, black: null });
    setText('name-top', 'Loading…');
    setText('material-top', '');
    setText('material-bottom', '');
    setText('status', '');
    setClock(null, null, 'w', false);
    if (engine) engine.stop();
    resetAnalysisView();
  }

  function setHeader(label, name) {
    setText('channel-label', label);
    setText('channel-name', name);
    setClass('channel-name', name.length > 26 ? 'long' : '');
  }

  // ---------------------------------------------------------------- TV source

  function feedUrl(key) {
    if (state.mode === 'game') return API + '/api/stream/game/' + state.gameId;
    return key === 'best' ? API + '/api/tv/feed' : API + '/api/tv/' + key + '/feed';
  }

  function tvPlayer(p) {
    if (!p) return null;
    var user = p.user || {};
    return {
      name: user.name || (p.ai ? 'Stockfish level ' + p.ai : 'Anonymous'),
      title: user.title || '',
      rating: p.rating || ''
    };
  }

  function onTvMessage(msg) {
    if (!msg || !msg.d || state.mode !== 'tv') return;
    var d = msg.d;
    if (msg.t === 'featured') {
      var players = { white: null, black: null };
      var white = null, black = null;
      for (var i = 0; d.players && i < d.players.length; i++) {
        var p = d.players[i];
        players[p.color] = tvPlayer(p);
        if (p.color === 'white') white = p.seconds;
        else black = p.seconds;
      }
      setOrientation(d.orientation || 'white');
      showPlayers(players);
      state.result = '';
      setText('status', '');
      state.live = { fen: null, lm: null };
      state.viewPly = null;
      evals = {};
      startTvHistory(d.id, d.fen);
      setLive(d.fen, null);
      setClock(white, black, turnOf(d.fen), false);
    } else if (msg.t === 'fen') {
      tvMove(d.fen, d.lm, moverClock(d.fen, d.wc, d.bc));
      setLive(d.fen, d.lm);
      // Clocks start once both sides have made their first move.
      var parts = d.fen.split(' ');
      var plies = ((parseInt(parts[5], 10) || 1) - 1) * 2 + (parts[1] === 'b' ? 1 : 0);
      setClock(d.wc, d.bc, turnOf(d.fen), plies >= 2);
    }
  }

  function connectTv() {
    disconnectTv();
    var key = CHANNELS[state.channel].key;
    var xhr = new XMLHttpRequest();
    var s = { xhr: xhr, seen: 0, lastData: Date.now(), timer: null };
    stream = s;

    function consume() {
      if (s !== stream) return;
      var text = xhr.responseText || '';
      var end = text.lastIndexOf('\n');
      if (end < s.seen) return;
      var chunk = text.substring(s.seen, end);
      s.seen = end + 1;
      s.lastData = Date.now();
      var lines = chunk.split('\n');
      for (var i = 0; i < lines.length; i++) {
        var line = lines[i].replace(/^\s+|\s+$/g, '');
        if (!line) continue;
        try {
          if (state.mode === 'game') onGameMessage(JSON.parse(line));
          else onTvMessage(JSON.parse(line));
        } catch (e) { /* skip bad line */ }
      }
      if (text.length > MAX_STREAM_CHARS) retryTv(0);
    }

    xhr.open('GET', feedUrl(key), true);
    xhr.setRequestHeader('Accept', 'application/x-ndjson');
    xhr.onprogress = consume;
    xhr.onreadystatechange = function () {
      if (xhr.readyState === 3) consume();
      if (xhr.readyState === 4 && s === stream) {
        consume();
        if (state.mode === 'game' && xhr.status === 200) {
          checkGameOver();
          return;
        }
        if (xhr.status === 429) {
          setText('status', 'Lichess asked us to slow down — retrying in a minute');
          retryTv(60000);
        } else {
          setText('status', xhr.status === 0 ? 'Connection lost — reconnecting…' : 'Stream ended — reconnecting…');
          retryTv(3000);
        }
      }
    };
    xhr.send();

    s.timer = setInterval(function () {
      if (s === stream && Date.now() - s.lastData > STALL_MS) {
        setText('status', 'No data — reconnecting…');
        retryTv(0);
      }
    }, 5000);
  }

  function retryTv(delay) {
    disconnectTv();
    clearTimeout(retryTimer);
    retryTimer = setTimeout(connectTv, delay);
  }

  function disconnectTv() {
    clearTimeout(retryTimer);
    if (!stream) return;
    var s = stream;
    stream = null;
    clearInterval(s.timer);
    try { s.xhr.abort(); } catch (e) { /* ignore */ }
  }

  function rememberPrevious() {
    if (!state.watching) return;
    if (state.mode === 'broadcast' && state.tour && state.gameId) {
      previousWatch = { kind: 'broadcast', roundId: state.tour.roundId, gameId: state.gameId, label: state.tour.tourName };
    } else if (state.mode === 'tv') {
      previousWatch = { kind: 'tv', channel: state.channel, label: CHANNELS[state.channel].label };
    } else if (state.mode === 'game' && state.gameId) {
      previousWatch = { kind: 'game', gameId: state.gameId, label: 'Lichess game' };
    }
    if (pip && state.settings.pip === 'previous') setTimeout(updatePip, 0);
  }

  function watchChannel(index) {
    if (state.mode !== 'tv' || state.channel !== index) rememberPrevious();
    state.watching = true;
    var n = CHANNELS.length;
    index = ((index % n) + n) % n;
    clearGame();
    state.mode = 'tv';
    state.tour = null;
    state.gameId = null;
    state.channel = index;
    LTV.savePref('channel', CHANNELS[index].key);
    setHeader('Lichess TV', CHANNELS[index].label);
    setText('hint-switch', 'channel');
    showToast(CHANNELS[index].label);
    resetRotate();
    if (quad && quad.isOpen) return;    // the 4-board view has its own data
    connectTv();
  }

  // ---------------------------------------------------------------- any Lichess game
  // Games of the people you follow and your own: /api/stream/game/{id}
  // sends every position from the start, then each new move.

  function watchLichessGame(gameId, label) {
    if (state.gameId !== gameId) rememberPrevious();
    state.watching = true;
    clearGame();
    state.mode = 'game';
    state.tour = null;
    state.gameId = gameId;
    state.gameVariant = 'standard';
    setOrientation('white');
    setHeader('Lichess game', label || 'Live game');
    setText('hint-switch', 'channel');
    history.reset(gameId);
    resetRotate();
    quietUntil = Date.now() + 2000;
    connectTv();
  }

  function onGameMessage(d) {
    if (!d || state.mode !== 'game') return;
    var now = Date.now();
    // The stream first replays every position quickly: stay quiet and draw
    // only the last one.
    var burst = now - lastStreamMsg < 120;
    lastStreamMsg = now;
    if (burst) quietUntil = now + 400;
    if (d.players) {
      var p = d.players;
      var me = LTV.account && LTV.account.username ? LTV.account.username.toLowerCase() : '';
      var blackIsMe = p.black && p.black.user && p.black.user.id === me;
      setOrientation(blackIsMe ? 'black' : 'white');
      showPlayers({ white: tvPlayer(p.white), black: tvPlayer(p.black) });
      state.gameVariant = d.variant ? d.variant.key : 'standard';
      var start = d.initialFen && d.initialFen !== 'startpos' ? d.initialFen : null;
      if (tvHistoryAvailable() && history.loadSan(start, [], '')) history.connected = true;
      fetchGameOpening(d.id || state.gameId);
      if (d.status && d.status.name && d.status.name !== 'started') checkGameOver();
      return;
    }
    if (!d.fen) return;
    if (d.lm && history.ok) history.appendUci(d.lm, moverClock(d.fen, d.wc, d.bc));
    var parts = d.fen.split(' ');
    var plies = ((parseInt(parts[5], 10) || 1) - 1) * 2 + (parts[1] === 'b' ? 1 : 0);
    setClock(d.wc, d.bc, turnOf(d.fen), plies >= 2 && !state.result);
    clearTimeout(burstTimer);
    if (burst) {
      state.live = { fen: d.fen, lm: d.lm || null };
      burstTimer = setTimeout(function () { if (state.viewPly === null) display(state.live.fen, state.live.lm); }, 150);
    } else {
      setLive(d.fen, d.lm);
    }
  }

  function fetchGameOpening(gameId) {
    LTV.getJson(API + '/game/export/' + gameId + '?moves=false&clocks=false&opening=true', function (err, g) {
      if (err || !g || state.gameId !== gameId) return;
      if (g.opening) { history.opening = (g.opening.eco ? g.opening.eco + '  ' : '') + g.opening.name; history.version++; }
      if (g.clock) history.increment = g.clock.increment || 0;
      renderMoves();
    });
  }

  function checkGameOver() {
    var id = state.gameId;
    LTV.getJson(API + '/game/export/' + id + '?moves=false&clocks=false', function (err, g) {
      if (state.gameId !== id || state.mode !== 'game') return;
      if (!err && g && g.status !== 'started' && g.status !== 'created') {
        setClock(state.clock.white, state.clock.black, state.clock.turn, false);
        setResult(g.winner === 'white' ? '1-0' : g.winner === 'black' ? '0-1' : '½-½');
      } else {
        retryTv(3000);
      }
    });
  }

  // ---------------------------------------------------------------- move history
  // TV: the game export misses the last few moves of a live game, so moves
  // from the live feed are kept in liveTail until the export catches up.

  // Variant of what is on screen: a TV channel key or a game's variant.
  function variantKey() {
    if (state.mode === 'game') return state.gameVariant || 'standard';
    if (state.mode === 'broadcast') return 'standard';
    return CHANNELS[state.channel].key;
  }

  function tvHistoryAvailable() {
    var key = variantKey();
    return !LTV.VARIANTS[key] && key !== 'chess960';
  }

  function startTvHistory(gameId, fen) {
    history.reset(gameId);
    history.connected = false;
    liveTail = [{ fen: fen, lm: null }];
    clearTimeout(historyTimer);
    if (tvHistoryAvailable()) loadTvHistory(gameId);
    renderMoves();
  }

  function loadTvHistory(gameId) {
    LTV.fetchTvMoves(gameId, function (err, d) {
      if (history.gameId !== gameId || state.mode !== 'tv') return;
      if (err || d.variant !== 'standard') return renderMoves();
      history.loadSan(d.startFen, d.sans, d.opening, d.clocks);
      history.increment = d.increment || 0;
      history.connected = false;
      joinTail();
      renderMoves();
    });
  }

  // Join the exported moves to the positions seen on the live feed.
  function joinTail() {
    var key = LTV.boardKey(history.lastFen());
    for (var j = liveTail.length - 1; j >= 0; j--) {
      if (LTV.boardKey(liveTail[j].fen) !== key) continue;
      for (var k = j + 1; k < liveTail.length; k++) {
        if (!history.appendUci(liveTail[k].lm, liveTail[k].clock)) return retryTvHistory();
      }
      history.connected = true;
      liveTail = [];
      return;
    }
    retryTvHistory();
  }

  function retryTvHistory() {
    var id = history.gameId;
    clearTimeout(historyTimer);
    historyTimer = setTimeout(function () {
      if (history.gameId === id && state.mode === 'tv') loadTvHistory(id);
    }, 6000);
  }

  function tvMove(fen, lm, clock) {
    if (history.connected) {
      if (history.appendUci(lm, clock)) return;
      if (history.indexOf(fen) !== null) return;
      history.connected = false;          // lost track: start over
      liveTail = [{ fen: fen, lm: lm }];
      retryTvHistory();
      return;
    }
    liveTail.push({ fen: fen, lm: lm, clock: clock });
    if (liveTail.length > 60) liveTail.shift();
    if (history.ok) joinTail();
  }

  // Broadcasts: the game's PGN, refreshed when the round shows new moves.
  function syncBroadcastHistory(g) {
    if (history.gameId !== g.id) {
      history.reset(g.id);
      loadBroadcastHistory(g.id);
      return;
    }
    if (!history.ok || !g.fen || LTV.boardKey(history.lastFen()) === LTV.boardKey(g.fen)) return;
    var raw = g.players || [];
    var moved = turnOf(g.fen) === 'w' ? raw[1] : raw[0];
    var clock = moved && moved.clock !== undefined ? moved.clock / 100 : null;
    if (g.lastMove && history.appendUci(g.lastMove, clock) && LTV.boardKey(history.lastFen()) === LTV.boardKey(g.fen)) return;
    loadBroadcastHistory(g.id);           // several moves at once: reload
  }

  function loadBroadcastHistory(gameId) {
    var tour = state.tour;
    if (historyLoading || !tour) return;
    historyLoading = true;
    LTV.fetchBroadcastPgn(tour.roundId, gameId, function (err, pgn) {
      historyLoading = false;
      if (history.gameId !== gameId || state.gameId !== gameId) return;
      if (!err) history.loadPgn(pgn);
      history.increment = incrementOf(tour);
      history.connected = true;
      renderMoves();
    });
  }

  // "90 min / 40 moves + 30 min + 30 sec / move" -> 30
  function incrementOf(tour) {
    var tc = tour && tour.info && tour.info.tc ? tour.info.tc : '';
    var m = /\+\s*(\d+)\s*(s|sec)/i.exec(tc) || /\+\s*(\d+)\s*$/.exec(tc);
    return m ? parseInt(m[1], 10) : 0;
  }

  // Index of the ply on the board: the replayed one, or the live position.
  function plyShown() {
    if (state.viewPly !== null) return state.viewPly;
    var i = state.live.fen ? history.indexOf(state.live.fen) : null;
    return i === null ? history.length() - 1 : i;
  }

  function movesAvailable() {
    return history.ok && (state.mode === 'broadcast' || tvHistoryAvailable());
  }

  function moverClock(fen, wc, bc) {
    // The side that just moved is the one not to move now.
    return turnOf(fen) === 'w' ? bc : wc;
  }

  function renderMoves() {
    if (!moveList) return;
    var ok = movesAvailable();
    var at = plyShown();
    moveList.render(history, at, ok);
    var pipOn = pip && pip.visible();
    setClass('moves', (ok || history.gameId) && !pipOn ? '' : 'hidden');
    var timesShown = ok && state.settings.timeChart && timeChart.render(history, at);
    $('timechart').setAttribute('class', timesShown ? '' : 'hidden');
    if (!ok) setText('opening', history.gameId && !history.ok && state.mode === 'tv' && !tvHistoryAvailable()
      ? 'Move list not available for this variant' : (history.gameId ? 'Loading moves…' : ''));
    renderGraph();
  }

  var graphTimer = null;
  function renderGraph() {
    if (graphTimer) return;
    graphTimer = setTimeout(function () {
      graphTimer = null;
      var show = state.settings.analysis && movesAvailable() && analysisAllowed();
      $('evalgraph').setAttribute('class', show ? '' : 'hidden');   // an SVG: no className
      if (show) graph.render(history, evals, plyShown());
    }, 250);
  }

  // ◀ ▶ on the watch screen: step through the game; past the last move
  // returns to the live position.
  function stepMove(d) {
    if (!movesAvailable() || !history.length()) {
      showToast(history.gameId && !history.ok ? 'Loading moves…' : 'No moves to replay');
      return;
    }
    var last = history.length() - 1;
    var next = plyShown() + d;
    if (next < -1) next = -1;
    if (d > 0 && next >= last && (state.viewPly === null || history.indexOf(state.live.fen) !== null)) {
      goLive();
      return;
    }
    if (next > last) next = last;
    state.viewPly = next;
    display(history.fenAt(next), next >= 0 ? history.plies[next].uci : null);
    updateReplay();
  }

  function goLive() {
    if (state.viewPly === null) return;
    state.viewPly = null;
    if (state.live.fen) display(state.live.fen, state.live.lm);
    updateReplay();
  }

  function updateReplay() {
    if (state.viewPly === null) {
      setText('replay', '');
      setClass('replay', 'hidden');
      return;
    }
    var p = state.viewPly >= 0 ? history.plies[state.viewPly] : null;
    var where = p ? 'move ' + p.moveNo + (p.color === 'w' ? '. ' : '… ') + p.san : 'start of the game';
    setText('replay', 'Replay  ·  ' + where + '   —   ▶ to go back to live');
    setClass('replay', '');
  }

  // ---------------------------------------------------------------- sounds

  function soundOnce(kind) {
    if (!state.settings.sounds || browse.isOpen || (quad && quad.isOpen) || (puzzle && puzzle.isOpen)) return;
    if (Date.now() < quietUntil) return;
    if (document.hidden || document.webkitHidden) return;
    LTV.playSound(kind);
  }

  function moveSound(prevFen, fen) {
    state.sawMove = true;
    var i = history.indexOf(fen);
    var san = i !== null && i >= 0 ? history.plies[i].san : '';
    var kind = 'move';
    if (san) {
      if (san.indexOf('+') !== -1) kind = 'check';
      else if (san.indexOf('x') !== -1) kind = 'capture';
      if (san.indexOf('#') !== -1) kind = 'check';
    } else if (pieceCount(fen) < pieceCount(prevFen)) {
      kind = 'capture';
    }
    soundOnce(kind);
  }

  function pieceCount(fen) {
    return ((fen || '').split(' ')[0].match(/[a-zA-Z]/g) || []).length;
  }

  // ---------------------------------------------------------------- broadcast source

  function broadcastPlayer(p) {
    if (!p) return null;
    var extra = [];
    if (p.fed) extra.push(p.fed);
    var st = state.tour && state.tour.standings ? state.tour.standings[p.name] : null;
    if (st) extra.push(LTV.formatScore(st.score) + '/' + st.played + ' pts' + (st.rank ? '  ·  #' + st.rank : ''));
    return {
      name: LTV.starName(p.name || '?'),
      title: p.title || '',
      rating: p.rating || '',
      extra: extra.join('  ·  ')
    };
  }

  // Load the tournament standings, then redraw the players with their points.
  function refreshStandings() {
    var tour = state.tour;
    if (!tour) return;
    var before = tour.playersAt;
    LTV.loadStandings(tour, function () {
      if (state.tour !== tour || tour.playersAt === before) return;
      var found = findGame(state.gameId);
      if (found) {
        var ps = found.game.players || [];
        showPlayers({ white: broadcastPlayer(ps[0]), black: broadcastPlayer(ps[1]) });
      }
    });
  }

  function findGame(id) {
    var games = state.tour ? state.tour.games : [];
    for (var i = 0; i < games.length; i++) if (games[i].id === id) return { game: games[i], index: i };
    return null;
  }

  // tour: { tourName, roundName, roundId, games, ... } from browse.js
  function watchGame(tour, gameId) {
    if (state.gameId !== gameId) rememberPrevious();
    state.watching = true;
    clearGame();
    if (!state.tour || state.tour.roundId !== tour.roundId) { alertState = {}; alertQueue = []; }
    state.mode = 'broadcast';
    state.tour = tour;
    state.gameId = gameId;
    hideAlert();
    setOrientation('white');
    setHeader('Broadcast · ' + tour.roundName, tour.tourName);
    setText('hint-switch', 'board');
    var found = findGame(gameId);
    if (found) {
      var ps = found.game.players || [];
      showToast('Board ' + (found.index + 1) + ' · ' +
        LTV.shortName(ps[0] && ps[0].name) + ' – ' + LTV.shortName(ps[1] && ps[1].name));
      showBroadcastGame(found.game);
    }
    refreshStandings();
    resetRotate();
    startPolling();
  }

  function showBroadcastGame(g) {
    var ps = g.players || [];
    showPlayers({ white: broadcastPlayer(ps[0]), black: broadcastPlayer(ps[1]) });
    var finished = g.status && g.status !== '*';
    if (!g.fen) {
      setResult('');
      setText('status', 'Game not started yet');
      return;
    }
    syncBroadcastHistory(g);
    setLive(g.fen, g.lastMove);
    setResult(finished ? g.status : '');
    var c = LTV.broadcastClocks(g);
    setClock(c.white, c.black, c.turn, c.live);
  }

  function startPolling() {
    stopPolling();
    pollTimer = setInterval(pollRound, ROUND_POLL_MS);
  }

  function stopPolling() {
    clearInterval(pollTimer);
    pollTimer = null;
  }

  function pollRound() {
    var tour = state.tour;
    if (!tour || state.mode !== 'broadcast') return;
    var roundId = tour.roundId;
    LTV.getJson(API + '/api/broadcast/-/-/' + roundId, function (err, data) {
      if (err || !data || state.tour !== tour || tour.roundId !== roundId) return;
      tour.games = data.games || [];
      var found = findGame(state.gameId);
      if (found) showBroadcastGame(found.game);
      if (quad && quad.isOpen) quad.render();
      checkAlerts(tour);
      if (pip) pip.render();
      refreshStandings();   // refetches at most once a minute
    });
  }

  // liveOnly: skip finished and unstarted games when any are live.
  function stepGame(delta, liveOnly) {
    var tour = state.tour;
    if (!tour || !tour.games.length) return;
    var found = findGame(state.gameId);
    var idx = found ? found.index : 0;
    var n = tour.games.length;
    var next = ((idx + delta) % n + n) % n;
    if (liveOnly) {
      for (var i = 1; i <= n; i++) {
        var j = ((idx + delta * i) % n + n) % n;
        if (LTV.gameStatus(tour.games[j]) === 'live') { next = j; break; }
      }
    }
    watchGame(tour, tour.games[next].id);
  }

  // ---------------------------------------------------------------- live alerts
  // Other boards of the round are evaluated in the background (Lichess cloud
  // first, then a quick Stockfish search while it is free). A big swing in
  // the evaluation, or a finished game, shows an alert; OK jumps there.

  var SWING = 0.5;   // change in White's winning chances (-1..1) that counts

  function checkAlerts(tour) {
    if (!state.settings.alerts || state.mode !== 'broadcast') return;
    for (var i = 0; i < tour.games.length; i++) {
      var g = tour.games[i];
      if (g.id === state.gameId || !g.fen) continue;
      var st = alertState[g.id];
      var finished = g.status && g.status !== '*';
      if (!st) {
        // First time we see this board: remember it, nothing to compare yet.
        alertState[g.id] = { fen: g.fen, status: g.status, share: null, text: '' };
        if (!finished) queueAlertEval(g.id);
        continue;
      }
      if (finished && st.status !== g.status) {
        st.status = g.status;
        showAlert(tour, g, i, resultLine(g));
        continue;
      }
      if (g.fen !== st.fen) {
        st.fen = g.fen;
        if (!finished) queueAlertEval(g.id);
      }
    }
    processAlerts();
  }

  function resultLine(g) {
    var ps = g.players || [];
    var w = LTV.shortName(ps[0] && ps[0].name), b = LTV.shortName(ps[1] && ps[1].name);
    if (g.status === '1-0') return w + ' wins' + (g.check === '#' ? ' by checkmate' : '');
    if (g.status === '0-1') return b + ' wins' + (g.check === '#' ? ' by checkmate' : '');
    return 'Draw agreed';
  }

  function queueAlertEval(id) {
    if (alertQueue.indexOf(id) < 0) alertQueue.push(id);
  }

  function gameById(tour, id) {
    for (var i = 0; i < tour.games.length; i++) if (tour.games[i].id === id) return { game: tour.games[i], index: i };
    return null;
  }

  // Evaluate the next queued board. Returns true when it used the engine.
  function processAlerts() {
    var tour = state.tour;
    while (alertQueue.length && tour) {
      var id = alertQueue[0];
      var f = gameById(tour, id);
      if (!f || !f.game.fen) { alertQueue.shift(); continue; }
      var fen = f.game.fen;
      var c = cloudCache[LTV.boardKey(fen)];
      if (c === undefined && cloudWanted()) {
        fetchCloud(fen, processAlerts);
        return false;
      }
      if (c && c.pvs && c.pvs.length) {
        alertQueue.shift();
        var sign = turnOf(fen) === 'w' ? 1 : -1;
        var pv = c.pvs[0];
        alertEval(id, fen, pv.mate !== undefined ? { mate: pv.mate * sign } : { cp: (pv.cp || 0) * sign });
        continue;
      }
      if (engine.busy()) return false;     // waits for the engine to be free
      alertQueue.shift();
      engine.analyse(fen, { lines: 1, go: 'go depth 10', tag: 'alert:' + id });
      return true;
    }
    return false;
  }

  function alertEval(id, fen, line) {
    var st = alertState[id];
    var tour = state.tour;
    if (!st || !tour) return;
    var sc = LTV.scoreOf(line, turnOf(fen));
    var before = st.share, beforeText = st.text;
    st.share = sc.white;
    st.text = sc.text;
    if (before === null || Math.abs(sc.white - before) < SWING) return;
    var f = gameById(tour, id);
    if (!f) return;
    showAlert(tour, f.game, f.index, 'Big swing: ' + beforeText + ' → ' + sc.text);
  }

  function showAlert(tour, g, index, text) {
    var ps = g.players || [];
    setText('alert-title', '⚡ Board ' + (index + 1) + '  ·  ' + LTV.shortName(ps[0] && ps[0].name) +
      ' – ' + LTV.shortName(ps[1] && ps[1].name));
    setText('alert-text', text);
    setClass('alert', '');
    alertShown = { tour: tour, gameId: g.id };
    soundOnce('check');
    clearTimeout(alertTimer);
    alertTimer = setTimeout(hideAlert, 10000);
  }

  // For checking from the browser console: what the alert scanner knows.
  LTV.alertDebug = function () { return { boards: alertState, queue: alertQueue, show: showAlert }; };

  function hideAlert() {
    clearTimeout(alertTimer);
    alertShown = null;
    setClass('alert', 'hidden');
  }

  // ---------------------------------------------------------------- auto-rotate

  function resetRotate() { rotateAt = Date.now(); }

  function tickRotate() {
    var secs = state.settings.rotate;
    var paused = !secs || !state.watching || browse.isOpen || state.viewPly !== null;
    if (paused) {
      setClass('rotate-badge', 'hidden');
      if (!secs || state.viewPly !== null) resetRotate();
      return;
    }
    var left = Math.ceil((secs * 1000 - (Date.now() - rotateAt)) / 1000);
    setText('rotate-badge', '⟳ ' + LTV.formatClock(Math.max(0, left)));
    setClass('rotate-badge', '');
    if (left > 0) return;
    resetRotate();
    if (quad && quad.isOpen) quad.nextPage();
    else if (state.mode === 'broadcast') stepGame(1, true);
    else watchChannel(nextStandardChannel());
  }

  // Auto-rotate on TV skips variant channels.
  function nextStandardChannel() {
    for (var i = 1; i <= CHANNELS.length; i++) {
      var j = (state.channel + i) % CHANNELS.length;
      if (!LTV.VARIANTS[CHANNELS[j].key]) return j;
    }
    return state.channel + 1;
  }

  // ---------------------------------------------------------------- analysis

  function analysisAllowed() {
    return !LTV.VARIANTS[variantKey()];
  }

  function runAnalysis() {
    if (!state.settings.analysis || !state.fen) return;
    if (!analysisAllowed()) {
      engine.stop();
      board.setArrows([]);
      setText('analysis-info', 'Stockfish does not play this variant');
      showLines([]);
      setEval(null);
      return;
    }
    var fen = state.fen;
    if (cloudWanted()) {
      var c = cloudCache[LTV.boardKey(fen)];
      if (c === undefined) {
        engine.stop();
        setText('analysis-info', 'Checking Lichess cloud…');
        fetchCloud(fen, function () { if (state.fen === fen && state.settings.analysis) runAnalysis(); });
        return;
      }
      if (c && cloudGoodEnough(c)) {
        engine.stop();
        showCloud(fen, c);
        setTimeout(fillGraph, 50);
        return;
      }
    }
    engine.analyse(fen, {
      chess960: isChess960(),
      lines: state.settings.lines,
      go: limitOf(state.settings.limit).go,
      tag: 'main'
    });
  }

  function isChess960() {
    return variantKey() === 'chess960';
  }

  // ---- Lichess cloud evaluations: deep results stored on Lichess for
  // positions people have analysed, shown instantly instead of searching.

  function cloudWanted() {
    return state.settings.cloud && !isChess960() && Date.now() > cloudBlockedUntil;
  }

  function cloudGoodEnough(c) {
    if (!c.pvs || c.pvs.length < state.settings.lines) return false;
    var m = /go depth (\d+)/.exec(limitOf(state.settings.limit).go);
    return c.depth >= (m ? parseInt(m[1], 10) : 20);
  }

  function fetchCloud(fen, done) {
    var key = LTV.boardKey(fen);
    if (cloudPending === key) return;
    cloudPending = key;
    var xhr = new XMLHttpRequest();
    xhr.open('GET', API + '/api/cloud-eval?multiPv=3&fen=' + encodeURIComponent(fen), true);
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4) return;
      if (cloudPending === key) cloudPending = null;
      if (xhr.status === 200) {
        try { cloudCache[key] = JSON.parse(xhr.responseText); } catch (e) { cloudCache[key] = false; }
      } else if (xhr.status === 404) {
        cloudCache[key] = false;
      } else {
        // Rate limited or offline: use the TV's own Stockfish for a while.
        cloudBlockedUntil = Date.now() + (xhr.status === 429 ? 120000 : 30000);
      }
      done();
    };
    xhr.send();
  }

  // Cloud scores are from White's side; the engine's are from the side to move.
  function showCloud(fen, c) {
    var sign = turnOf(fen) === 'w' ? 1 : -1;
    var lines = [];
    for (var i = 0; i < c.pvs.length && i < state.settings.lines; i++) {
      var pv = c.pvs[i];
      var l = { pv: (pv.moves || '').split(' '), depth: c.depth, multipv: i + 1 };
      if (pv.mate !== undefined) l.mate = pv.mate * sign; else l.cp = (pv.cp || 0) * sign;
      lines.push(l);
    }
    renderLines({ fen: fen, depth: c.depth, lines: lines }, 'Lichess cloud');
  }

  // ---- eval graph: fill positions without an evaluation while the
  // engine has nothing else to do.

  function recordEval(fen, line) {
    if (!line) return;
    var k = LTV.boardKey(fen);
    evals[k] = LTV.scoreOf(line, turnOf(fen)).white;
    renderGraph();
  }

  function fillGraph() {
    if (!state.settings.analysis || !movesAvailable() || !analysisAllowed() || engine.busy()) return;
    var todo = LTV.EvalGraph.missing(history, evals, plyShown());
    for (var i = 0; i < todo.length; i++) {
      var c = cloudCache[LTV.boardKey(todo[i])];
      if (c && c.pvs && c.pvs.length) {
        var sign = turnOf(todo[i]) === 'w' ? 1 : -1;
        var pv = c.pvs[0];
        recordEval(todo[i], pv.mate !== undefined ? { mate: pv.mate * sign } : { cp: (pv.cp || 0) * sign });
        continue;
      }
      engine.analyse(todo[i], { lines: 1, go: 'go depth 12', tag: 'graph' });
      return;
    }
  }

  function applyAnalysisVisibility() {
    var on = state.settings.analysis;
    setClass('analysis', on ? '' : 'hidden');
    setClass('evalbar', on ? '' : 'hidden');
    setText('hint-analysis', on ? 'hide analysis' : 'analysis');
  }

  function setAnalysis(on) {
    state.settings.analysis = on;
    LTV.savePref('analysis', on ? 'on' : 'off');
    applyAnalysisVisibility();
    if (on) {
      resetAnalysisView();
      runAnalysis();
    } else {
      engine.stop();
      board.setArrows([]);
    }
    renderGraph();
  }

  function buildPvRows() {
    var box = $('analysis-lines');
    for (var i = 0; i < 3; i++) {
      var row = LTV.el('div', 'pv hidden');
      var ev = LTV.el('span', 'eval', '…');
      var moves = LTV.el('span', 'pv-moves', '');
      row.appendChild(ev);
      row.appendChild(moves);
      box.appendChild(row);
      pvRows.push({ row: row, ev: ev, moves: moves });
    }
  }

  // lines: [{ text, cls, moves }]
  // count: how many rows to show; defaults to the Lines setting.
  function showLines(lines, count) {
    var rows = count || state.settings.lines;
    var single = rows === 1;
    setClass('analysis-lines', single ? 'single' : 'multi');
    for (var i = 0; i < pvRows.length; i++) {
      var r = pvRows[i];
      var l = lines[i];
      var wanted = i < rows;
      setClass(r.row, 'pv' + (wanted ? '' : ' hidden'));
      setText(r.ev, l ? l.text : (wanted ? '…' : ''));
      setClass(r.ev, 'eval' + (l ? ' ' + l.cls : ''));
      setText(r.moves, l ? l.moves : '');
    }
  }

  function engineLabel() {
    return (state.engineStatus || 'Stockfish 19 Lite');
  }

  function resetAnalysisView() {
    setText('analysis-info', engineLabel());
    showLines([]);
    board.setArrows([]);
    setEval(null);
  }

  function onEngine(info) {
    if (info.status === 'idle') {
      setTimeout(function () { if (!processAlerts()) fillGraph(); }, 20);
      return;
    }
    if (info.tag && info.tag.indexOf('alert:') === 0) {
      if (info.depth >= 10 && info.lines[0]) alertEval(info.tag.substr(6), info.fen, info.lines[0]);
      return;
    }
    if (info.tag === 'graph') {
      if (info.depth >= 10 && info.lines[0]) recordEval(info.fen, info.lines[0]);
      return;
    }
    if (info.status) {
      if (info.status === 'loading') state.engineStatus = 'Starting ' + info.name + '…';
      else if (info.status === 'ready') state.engineStatus = info.name;
      else state.engineStatus = info.message;
      if (state.settings.analysis) setText('analysis-info', state.engineStatus);
      return;
    }
    if (info.lines[0] && info.depth >= 12) recordEval(info.fen, info.lines[0]);
    if (!state.settings.analysis || info.fen !== state.fen) return;
    renderLines(info, engineLabel());
  }

  // info: { fen, depth, lines: [{ cp | mate, pv }] } from Stockfish or the cloud.
  function renderLines(info, source) {
    if (info.lines[0]) recordEval(info.fen, info.lines[0]);
    var turn = turnOf(info.fen);
    var maxMoves = state.settings.lines === 1 ? 12 : 8;
    var shown = [];
    var arrows = [];
    var best = null;
    for (var i = 0; i < info.lines.length; i++) {
      var s = LTV.scoreOf(info.lines[i], turn);
      if (i === 0) best = s.white;
      var pv = info.lines[i].pv;
      var over = !pv.length;
      shown.push({
        text: s.text,
        cls: s.white > 0.02 ? 'white' : s.white < -0.02 ? 'black' : 'even',
        moves: over ? (info.lines[i].mate === 0 ? 'Checkmate' : 'Stalemate') : LTV.lineToText(info.fen, pv, maxMoves)
      });
      if (!over) arrows.push(pv[0]);
    }
    var limitText = source === 'Lichess cloud' ? 'stored analysis'
      : limitOf(state.settings.limit).label.toLowerCase().replace('never (keep thinking)', 'no limit');
    setText('analysis-info', source + '  ·  depth ' + info.depth + '  ·  ' + limitText);
    // A finished position has a single "line": checkmate or stalemate.
    showLines(shown, arrows.length ? null : 1);
    board.setArrows(arrows);
    setEval(best);
  }

  // white: -1 (Black winning) .. 1 (White winning), or null for unknown.
  var lastEval = null;
  function setEval(white) {
    lastEval = white;
    updateEvalBar();
  }

  function updateEvalBar() {
    var share = lastEval === null ? 50 : 50 + 50 * lastEval;   // % of bar that is White's
    var fill = $('evalbar-fill');
    fill.style.height = share.toFixed(1) + '%';
    fill.className = state.orientation === 'white' ? 'bottom' : 'top';
  }

  // ---------------------------------------------------------------- settings (for browse.js)

  // Each setting: a label, a hint, its choices and what to do on change.
  function onOff(v) { return v ? 'On' : 'Off'; }

  var SETTINGS = [
    { group: 'Analysis', label: 'Analysis', hint: 'Evaluation bar, best lines, arrows and graph (▲ on the remote)',
      value: function (s) { return onOff(s.analysis); },
      change: function () { setAnalysis(!state.settings.analysis); } },
    { label: 'Lines', hint: 'How many candidate moves are shown',
      value: function (s) { return s.lines === 1 ? '1 line' : s.lines + ' lines'; },
      change: function (dir) {
        var s = state.settings;
        s.lines = ((s.lines - 1 + dir) % 3 + 3) % 3 + 1;
        LTV.savePref('analysisLines', s.lines);
        resetAnalysisView();
        runAnalysis();
      } },
    { label: 'Stop at', hint: 'Search depth or thinking time per position',
      value: function (s) { return limitOf(s.limit).label; },
      change: function (dir) {
        var s = state.settings, n = LTV.LIMITS.length, at = 0;
        for (var i = 0; i < n; i++) if (LTV.LIMITS[i].key === s.limit) at = i;
        s.limit = LTV.LIMITS[((at + dir) % n + n) % n].key;
        LTV.savePref('analysisLimit', s.limit);
        runAnalysis();
      } },
    { label: 'Lichess cloud', hint: 'Use deep evaluations stored on Lichess when a position has one',
      value: function (s) { return onOff(s.cloud); },
      change: function () {
        var s = state.settings;
        s.cloud = !s.cloud;
        LTV.savePref('cloud', s.cloud ? 'on' : 'off');
        cloudBlockedUntil = 0;
        runAnalysis();
      } },
    { group: 'Watching', label: 'Live alerts', hint: 'Tell me about big moments on other boards of the round',
      value: function (s) { return onOff(s.alerts); },
      change: function () {
        var s = state.settings;
        s.alerts = !s.alerts;
        LTV.savePref('alerts', s.alerts ? 'on' : 'off');
        alertState = {};
        alertQueue = [];
        hideAlert();
      } },
    { label: 'Second board', hint: 'A small extra board instead of the move list',
      value: function (s) { return { off: 'Off', previous: 'Previous game', favourite: 'Your players' }[s.pip]; },
      change: function (dir) {
        var opts = ['off', 'previous', 'favourite'];
        var s = state.settings;
        s.pip = opts[((opts.indexOf(s.pip) + dir) % 3 + 3) % 3];
        LTV.savePref('pip', s.pip);
        updatePip();
      } },
    { label: 'Time chart', hint: 'Bars for the time each move took, under the moves',
      value: function (s) { return onOff(s.timeChart); },
      change: function () {
        var s = state.settings;
        s.timeChart = !s.timeChart;
        LTV.savePref('timeChart', s.timeChart ? 'on' : 'off');
        renderMoves();
      } },
    { label: 'Move sounds', hint: 'A click for each move, a knock for captures, two notes for check',
      value: function (s) { return onOff(s.sounds); },
      change: function () {
        var s = state.settings;
        s.sounds = !s.sounds;
        LTV.savePref('sounds', s.sounds ? 'on' : 'off');
        if (s.sounds) LTV.playSound('move');
      } },
    { label: 'Auto-rotate', hint: 'Move to the next live board (or channel) on its own',
      value: function (s) { return rotateLabel(s.rotate); },
      change: function (dir) {
        var s = state.settings, m = ROTATE_CHOICES.length;
        var r = Math.max(0, ROTATE_CHOICES.indexOf(s.rotate));
        s.rotate = ROTATE_CHOICES[((r + dir) % m + m) % m];
        LTV.savePref('rotate', s.rotate);
        resetRotate();
      } },
    { group: 'Look', label: 'Board', hint: 'Colours of the squares',
      value: function (s) { return LTV.findByKey(LTV.BOARD_THEMES, s.boardTheme).label; },
      change: function (dir) { cycleTheme('boardTheme', LTV.BOARD_THEMES, dir); } },
    { label: 'Pieces', hint: 'Piece set from Lichess',
      value: function (s) { return LTV.findByKey(LTV.PIECE_SETS, s.pieceSet).label; },
      change: function (dir) { cycleTheme('pieceSet', LTV.PIECE_SETS, dir); } },
    { label: 'Large text', hint: 'Bigger moves, lines and names for watching from further away',
      value: function (s) { return onOff(s.large); },
      change: function () {
        var s = state.settings;
        s.large = !s.large;
        LTV.savePref('largeText', s.large ? 'on' : 'off');
        applyTheme();
      } }
  ];

  function settingRows() {
    var rows = [];
    for (var i = 0; i < SETTINGS.length; i++) {
      rows.push({ group: SETTINGS[i].group, label: SETTINGS[i].label, hint: SETTINGS[i].hint, value: SETTINGS[i].value(state.settings) });
    }
    return rows;
  }

  function adjustSetting(index, dir) {
    if (SETTINGS[index]) SETTINGS[index].change(dir);
  }

  function rotateLabel(secs) {
    if (!secs) return 'Off';
    return secs < 60 ? 'Every ' + secs + ' s' : 'Every ' + secs / 60 + ' min';
  }

  function cycleTheme(pref, list, dir) {
    var s = state.settings;
    var at = 0;
    for (var i = 0; i < list.length; i++) if (list[i].key === s[pref]) at = i;
    s[pref] = list[((at + dir) % list.length + list.length) % list.length].key;
    LTV.savePref(pref, s[pref]);
    applyTheme();
  }

  function applyTheme() {
    var s = state.settings;
    LTV.applyTheme(s.boardTheme, s.pieceSet, s.large);
    board.forgetPieces();
    if (state.fen) board.render(state.fen, state.lastMove);
    if (pip) pip.render(true);
  }

  // ---------------------------------------------------------------- second board

  function updatePip() {
    pip.setSource(state.settings.pip === 'previous' ? previousWatch : state.settings.pip === 'favourite' ? 'favourite' : null);
    renderMoves();
  }

  // ---------------------------------------------------------------- browse

  // fromGame: opened on top of a game (Back returns to it) rather than as
  // the home screen (Back leaves the app).
  function openBrowse(view, home) {
    browse.fromGame = !home && state.watching;
    if (!view) view = state.mode === 'broadcast' && state.tour ? 'tour' : 'tv';
    if (view === 'tour') {
      browse.tour = state.tour;
      browse.show('tour');
      // Opened from "Your players": load the rounds and groups too.
      if (!state.tour.rounds.length) {
        browse.openTour({ tourId: state.tour.tourId, tourName: state.tour.tourName,
          roundId: state.tour.roundId, roundName: state.tour.roundName });
      }
      browse.focusZone(LTV.Browse.CONTENT_ZONE);
    } else {
      browse.show(view);
    }
  }

  function closeBrowse() {
    browse.close();
  }

  // ---------------------------------------------------------------- 4 boards

  function openQuad() {
    if (state.mode === 'game') { showToast('4 boards is for TV channels and broadcasts'); return; }
    goLive();
    if (state.mode === 'tv') disconnectTv();
    engine.stop();
    setClass('stage', 'hidden');
    quad.show();
  }

  function closeQuad() {
    quad.hide();
    setClass('stage', '');
    // watchGame / watchChannel from the 4-board view already restarted
    // the game; otherwise pick up the one that was on screen.
    if ((state.mode === 'tv' || state.mode === 'game') && !stream) connectTv();
    if (state.fen) { var f = state.fen; state.fen = null; display(f, state.lastMove); }
  }

  function current() {
    return {
      previous: previousWatch,
      mode: state.mode,
      channel: state.channel,
      tour: state.tour,
      tourId: state.tour ? state.tour.tourId : null,
      roundId: state.tour ? state.tour.roundId : null,
      gameId: state.gameId
    };
  }

  // ---------------------------------------------------------------- input

  function exitApp() {
    // webOS closes the app on window.close(); a desktop browser ignores it.
    try { window.close(); } catch (e) { /* ignore */ }
  }

  function onKey(e) {
    var k = e.keyCode;
    var handled = true;
    LTV.unlockSound();
    resetRotate();

    if (puzzle.isOpen) {
      handled = puzzle.key(k);
    } else if (k === KEY.GREEN || k === KEY.A) {
      setAnalysis(!state.settings.analysis);
    } else if (browse.isOpen) {
      handled = browse.key(k);
    } else if (alertShown && k === KEY.ENTER) {
      var a = alertShown;
      hideAlert();
      watchGame(a.tour, a.gameId);
    } else if (quad.isOpen) {
      handled = quad.key(k);
    } else if (k === KEY.RED || k === KEY.T) {
      openBrowse('tv');
    } else if (k === KEY.YELLOW || k === KEY.B) {
      openBrowse(state.mode === 'broadcast' && state.tour ? 'tour' : 'broadcasts');
    } else if (k === KEY.BLUE || k === KEY.S) {
      openBrowse('settings');
    } else if (k >= 49 && k <= 57 && k - 49 < CHANNELS.length) {
      watchChannel(k - 49);       // number keys 1-9 jump to a TV channel
    } else if (k === KEY.LEFT || k === KEY.RIGHT) {
      stepMove(k === KEY.RIGHT ? 1 : -1);
    } else if (k === KEY.CH_DOWN) {
      if (state.mode === 'broadcast') stepGame(-1); else watchChannel(state.channel - 1);
    } else if (k === KEY.CH_UP) {
      if (state.mode === 'broadcast') stepGame(1); else watchChannel(state.channel + 1);
    } else if (k === KEY.UP) {
      setAnalysis(!state.settings.analysis);
    } else if (k === KEY.DOWN) {
      openQuad();
    } else if (k === KEY.ENTER) {
      openBrowse();
    } else if (k === KEY.BACK || k === KEY.ESC) {
      if (state.viewPly !== null) goLive();
      else openBrowse(null, true);     // back to the home screen
    } else {
      handled = false;
    }

    if (handled && e.preventDefault) e.preventDefault();
  }

  // Magic Remote pointer support.
  function onClick(e) {
    LTV.unlockSound();
    if (puzzle.isOpen) return puzzle.click(e);
    if (browse.isOpen) return browse.click(e.target);
    if (alertShown) {
      var t = e.target;
      while (t && t.id !== 'alert') t = t.parentNode;
      if (t) { var a = alertShown; hideAlert(); return watchGame(a.tour, a.gameId); }
    }
    if (quad.isOpen) return;
    var t = e.target;
    while (t && t !== document.body) {
      if (t.id === 'analysis' || t.id === 'evalbar') return setAnalysis(!state.settings.analysis);
      t = t.parentNode;
    }
    openBrowse();
  }

  // Pause network and engine while the app is in the background.
  function onVisibility() {
    var hidden = document.hidden || document.webkitHidden;
    if (hidden) {
      disconnectTv();
      stopPolling();
      engine.stop();
    } else if (!state.watching) {
      // still on the home screen: nothing to resume
    } else if (quad.isOpen) {
      quad.show();
    } else if (state.mode === 'tv' || state.mode === 'game') {
      if (!stream) connectTv();
    } else {
      pollRound();
      startPolling();
      if (state.fen) { var f = state.fen; state.fen = null; display(f, state.lastMove); }
    }
  }

  // ---------------------------------------------------------------- start

  function start() {
    board = new LTV.Board($('board'), BOARD_SIZE);
    engine = new LTV.Engine(onEngine);
    browse = new LTV.Browse({
      watchChannel: watchChannel,
      watchGame: watchGame,
      current: current,
      settingRows: settingRows,
      adjustSetting: adjustSetting,
      closeBrowse: closeBrowse,
      exitApp: exitApp,
      toast: showToast,
      watchLichessGame: watchLichessGame,
      openPuzzle: function (kind) { browse.close(); puzzle.open(kind); }
    });
    quad = new LTV.Quad({
      current: current,
      watchGame: watchGame,
      watchChannel: watchChannel,
      closeQuad: closeQuad
    });
    moveList = new LTV.MoveList($('movelist'), $('opening'));
    graph = new LTV.EvalGraph($('evalgraph'), 640, 56);
    timeChart = new LTV.TimeChart($('timechart'), 640, 40);
    pip = new LTV.Pip({ current: current, onChange: renderMoves, browse: function () { return browse; } });
    puzzle = new LTV.Puzzle({ close: function () { openBrowse('puzzles', !state.watching); }, sound: function (k) { if (state.settings.sounds) LTV.playSound(k); } });
    applyTheme();
    updatePip();
    buildPvRows();
    document.addEventListener('keydown', onKey, false);
    document.addEventListener('click', onClick, false);
    document.addEventListener('visibilitychange', onVisibility, false);
    document.addEventListener('webkitvisibilitychange', onVisibility, false);
    setInterval(renderClocks, 100);
    setInterval(tickRotate, 1000);
    updateEvalBar();
    applyAnalysisVisibility();
    resetAnalysisView();
    // The app opens on Browse; nothing plays until a game is picked.
    openBrowse('tv', true);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, false);
  } else {
    start();
  }
})();
