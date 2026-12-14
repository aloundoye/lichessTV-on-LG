#!/usr/bin/env node
// Writes app/config.js with the Mac's address on the home network, so the
// TV knows where the sign-in helper (tools/signin.js) runs.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

let ip = null;
const nets = os.networkInterfaces();
for (const name of Object.keys(nets)) {
  for (const n of nets[name]) if (!ip && n.family === 'IPv4' && !n.internal) ip = n.address;
}
const out = '/* Written by tools/write-config.js at build time. */\n' +
  'window.LTV = window.LTV || {};\n' +
  'window.LTV.HELPER = ' + JSON.stringify(ip ? 'http://' + ip + ':8765' : null) + ';\n';
fs.writeFileSync(path.join(__dirname, '..', 'app', 'config.js'), out);
console.log('Sign-in helper address: ' + (ip ? ip + ':8765' : 'none (no network)'));
