/*
 * Move sounds made with Web Audio, so no sound files are needed: a soft
 * click for a move, a deeper knock for a capture, two notes for check and
 * a short chord when the game ends. Plain ES5 for old TVs.
 */
(function () {
  'use strict';

  var LTV = window.LTV;
  var ctx = null;

  function audio() {
    if (ctx) return ctx;
    var A = window.AudioContext || window.webkitAudioContext;
    if (!A) return null;
    try { ctx = new A(); } catch (e) { ctx = null; }
    return ctx;
  }

  // Browsers start audio only after a key press or click.
  LTV.unlockSound = function () {
    var c = audio();
    if (c && c.state === 'suspended' && c.resume) c.resume();
  };

  // A short tone: freq in Hz, start delay and length in seconds.
  function tone(c, freq, delay, length, volume, type) {
    var t = c.currentTime + delay;
    var osc = c.createOscillator();
    var gain = c.createGain();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(freq, t);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(volume, t + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
    osc.connect(gain);
    gain.connect(c.destination);
    osc.start(t);
    osc.stop(t + length + 0.02);
  }

  // A burst of filtered noise, like a piece set down on wood.
  function knock(c, freq, length, volume) {
    var t = c.currentTime;
    var n = Math.floor(c.sampleRate * length);
    var buf = c.createBuffer(1, n, c.sampleRate);
    var data = buf.getChannelData(0);
    for (var i = 0; i < n; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 4);
    var src = c.createBufferSource();
    src.buffer = buf;
    var filter = c.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = freq;
    filter.Q.value = 1.2;
    var gain = c.createGain();
    gain.gain.value = volume;
    src.connect(filter);
    filter.connect(gain);
    gain.connect(c.destination);
    src.start(t);
  }

  // kind: 'move' | 'capture' | 'check' | 'end'
  LTV.playSound = function (kind) {
    var c = audio();
    if (!c || c.state === 'suspended') return;
    try {
      if (kind === 'capture') {
        knock(c, 900, 0.12, 1.6);
        tone(c, 160, 0, 0.12, 0.25, 'triangle');
      } else if (kind === 'check') {
        knock(c, 1600, 0.06, 1.0);
        tone(c, 880, 0.02, 0.16, 0.12);
        tone(c, 1175, 0.14, 0.2, 0.12);
      } else if (kind === 'end') {
        tone(c, 523, 0, 0.5, 0.1);
        tone(c, 659, 0.08, 0.5, 0.1);
        tone(c, 784, 0.16, 0.6, 0.1);
      } else {
        knock(c, 1600, 0.06, 1.0);
      }
    } catch (e) { /* ignore */ }
  };
})();
