// Draws the app icons (a small chessboard with a "TV" frame) as PNG files.
// No dependencies: writes the PNG bytes by hand using Node's zlib.
// Usage: node tools/make-icons.js
'use strict';

var fs = require('fs');
var path = require('path');
var zlib = require('zlib');

var CRC_TABLE = (function () {
  var t = [];
  for (var n = 0; n < 256; n++) {
    var c = n;
    for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  var c = 0xffffffff;
  for (var i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  var len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  var td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  var crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

function png(size, pixel) {
  var raw = Buffer.alloc(size * (size * 4 + 1));
  for (var y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (var x = 0; x < size; x++) {
      var p = pixel(x, y, size);
      var o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = p[0]; raw[o + 1] = p[1]; raw[o + 2] = p[2]; raw[o + 3] = p[3];
    }
  }
  var ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

var BG = [22, 21, 18, 255];
var FRAME = [232, 230, 227, 255];
var LIGHT = [240, 217, 181, 255];
var DARK = [181, 136, 99, 255];
var ACCENT = [224, 163, 58, 255];

function icon(x, y, s) {
  var u = s / 20;                 // grid unit
  var fx0 = 2 * u, fx1 = 18 * u;  // screen frame
  var fy0 = 2.5 * u, fy1 = 15.5 * u;
  var t = 1 * u;                  // frame thickness
  // Stand
  if (y >= fy1 && y < fy1 + 1.5 * u && x >= 9 * u && x < 11 * u) return FRAME;
  if (y >= fy1 + 1.5 * u && y < fy1 + 2.5 * u && x >= 6 * u && x < 14 * u) return ACCENT;
  if (x < fx0 || x >= fx1 || y < fy0 || y >= fy1) return BG;
  if (x < fx0 + t || x >= fx1 - t || y < fy0 + t || y >= fy1 - t) return FRAME;
  // 4x4 board inside the frame, centred
  var inner = fy1 - fy0 - 2 * t;
  var bx0 = (s - inner) / 2, by0 = fy0 + t;
  if (x < bx0 || x >= bx0 + inner) return BG;
  var cell = inner / 4;
  var cx = Math.floor((x - bx0) / cell), cy = Math.floor((y - by0) / cell);
  return (cx + cy) % 2 === 0 ? LIGHT : DARK;
}

var out = path.join(__dirname, '..', 'app');
fs.writeFileSync(path.join(out, 'icon.png'), png(80, icon));
fs.writeFileSync(path.join(out, 'largeIcon.png'), png(130, icon));
console.log('Wrote app/icon.png (80x80) and app/largeIcon.png (130x130)');
