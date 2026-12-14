/*
 * Runs Stockfish 19 Lite in a Web Worker and reports its analysis.
 *
 * Tries the WebAssembly build first and falls back to the slower asm.js
 * build on TVs whose browser cannot run it. Only one search runs at a time:
 * a new position stops the current search and starts as soon as the engine
 * reports "bestmove".
 */
(function () {
  'use strict';

  var LTV = window.LTV = window.LTV || {};

  var BUILDS = [
    { file: 'engine/stockfish-19-lite-single.js', name: 'Stockfish 19 Lite' },
    { file: 'engine/stockfish-19-asm.js', name: 'Stockfish 19 Lite (slow mode)' }
  ];
  var START_TIMEOUT = 30000;

  // onUpdate receives either
  //   { status: 'loading' | 'ready' | 'error' | 'idle', name, message }
  // or, while searching,
  //   { fen, depth, lines: [{ cp | mate, pv: [uci...], depth }, ...] }
  //   with lines[0] the best line.
  function Engine(onUpdate) {
    this.onUpdate = onUpdate;
    this.worker = null;
    this.ready = false;
    this.failed = false;
    this.name = '';
    this.current = null;
    this.pending = null;
    this.stopping = false;
    this.multiPv = 1;
  }

  Engine.prototype.start = function () {
    if (this.worker || this.failed) return;
    this.load(0);
  };

  Engine.prototype.load = function (index) {
    var self = this;
    if (index >= BUILDS.length) {
      this.failed = true;
      this.onUpdate({ status: 'error', message: 'Stockfish could not start on this TV' });
      return;
    }
    var build = BUILDS[index];
    var worker;
    try {
      worker = new Worker(build.file);
    } catch (e) {
      this.load(index + 1);
      return;
    }
    this.worker = worker;
    this.name = build.name;
    this.onUpdate({ status: 'loading', name: build.name });

    function fail() {
      clearTimeout(timer);
      if (self.worker !== worker) return;
      try { worker.terminate(); } catch (e) { /* ignore */ }
      self.worker = null;
      self.ready = false;
      self.current = null;
      self.load(index + 1);
    }
    var timer = setTimeout(fail, START_TIMEOUT);

    worker.onerror = function () { if (!self.ready) fail(); };
    worker.onmessage = function (ev) {
      var line = typeof ev.data === 'string' ? ev.data : '';
      if (!self.ready) {
        if (line === 'uciok') {
          clearTimeout(timer);
          self.ready = true;
          self.multiPv = 1;
          worker.postMessage('setoption name Hash value 32');
          worker.postMessage('isready');
          self.onUpdate({ status: 'ready', name: build.name });
          self.next();
        }
        return;
      }
      self.line(line);
    };
    worker.postMessage('uci');
  };

  // Analyse a position (full FEN). Replaces whatever was being analysed.
  // opts: { chess960, lines: 1-3, go: 'go depth 24' | 'go movetime 5000' | 'go infinite' }
  Engine.prototype.analyse = function (fen, opts) {
    opts = opts || {};
    var job = {
      fen: fen,
      chess960: !!opts.chess960,
      lines: Math.max(1, Math.min(3, opts.lines || 1)),
      go: opts.go || 'go depth 24',
      tag: opts.tag || 'main'       // passed back with each result
    };
    var c = this.current;
    if (c && !this.stopping && c.fen === job.fen && c.lines === job.lines && c.go === job.go && c.tag === job.tag) return;
    this.pending = job;
    if (!this.worker) this.start();
    else if (this.ready) this.next();
  };

  // True while a search is running or waiting to start.
  Engine.prototype.busy = function () {
    return !!(this.current || this.pending);
  };

  Engine.prototype.stop = function () {
    this.pending = null;
    if (this.current && !this.stopping && this.worker) {
      this.stopping = true;
      this.worker.postMessage('stop');
    }
  };

  Engine.prototype.next = function () {
    if (!this.pending || !this.ready) return;
    if (this.current) {
      if (!this.stopping) {
        this.stopping = true;
        this.worker.postMessage('stop');
      }
      return;   // continue on "bestmove"
    }
    var job = this.pending;
    this.pending = null;
    this.current = job;
    this.stopping = false;
    this.results = [];
    var w = this.worker;
    if (job.lines !== this.multiPv) {
      w.postMessage('setoption name MultiPV value ' + job.lines);
      this.multiPv = job.lines;
    }
    w.postMessage('setoption name UCI_Chess960 value ' + (job.chess960 ? 'true' : 'false'));
    w.postMessage('position fen ' + job.fen);
    w.postMessage(job.go);
  };

  Engine.prototype.line = function (line) {
    if (line.indexOf('bestmove') === 0) {
      var done = this.current;
      this.current = null;
      this.stopping = false;
      this.next();
      // Nothing else to do: say so, so the app can queue background work.
      if (!this.current && done) this.onUpdate({ status: 'idle', tag: done.tag, fen: done.fen });
      return;
    }
    if (line.indexOf('info ') !== 0 || !this.current || this.stopping) return;

    var t = line.split(' ');
    var info = { depth: 0, multipv: 1, pv: [] };
    for (var i = 1; i < t.length; i++) {
      switch (t[i]) {
        case 'depth': info.depth = parseInt(t[++i], 10); break;
        case 'multipv': info.multipv = parseInt(t[++i], 10); break;
        case 'lowerbound':
        case 'upperbound': return;   // partial result; wait for an exact one
        case 'score':
          var kind = t[++i];
          var val = parseInt(t[++i], 10);
          if (kind === 'cp') info.cp = val;
          else if (kind === 'mate') info.mate = val;
          break;
        case 'pv': info.pv = t.slice(i + 1); i = t.length; break;
      }
    }
    if (info.cp === undefined && info.mate === undefined) return;
    // In a finished position (checkmate or stalemate) there are no moves.
    if (!info.pv.length && !(info.depth === 0 && info.multipv === 1)) return;
    if (info.multipv < 1 || info.multipv > this.current.lines) return;

    this.results[info.multipv - 1] = info;
    var lines = [];
    for (var k = 0; k < this.current.lines; k++) if (this.results[k]) lines.push(this.results[k]);
    this.onUpdate({ tag: this.current.tag, fen: this.current.fen, depth: this.results[0] ? this.results[0].depth : info.depth, lines: lines });
  };

  LTV.Engine = Engine;
})();
