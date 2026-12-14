#!/usr/bin/env node
/*
 * Sign-in helper for the TV app. Lichess sign-in needs a web page to come
 * back to, which a TV app cannot provide, so this small server on the Mac
 * does it:
 *
 *   1. The TV shows a QR code for  http://<mac>:8765/start?tv=<id>
 *   2. The phone opens it and is sent to lichess.org to approve (OAuth with
 *      PKCE; only the "follow:read" permission is asked for).
 *   3. Lichess sends the phone back to /callback; the helper exchanges the
 *      code for a token.
 *   4. The TV asks /token?tv=<id> every few seconds and receives it once.
 *
 * Run with:  npm run signin      (stop with Ctrl-C when the TV says "Signed in")
 * No packages needed: only Node's own http, https and crypto.
 */
'use strict';

const http = require('http');
const https = require('https');
const crypto = require('crypto');
const os = require('os');

const PORT = 8765;
const CLIENT_ID = 'lichess-tv-webos';
const SCOPES = 'follow:read';
const sessions = {};   // tv id -> { verifier, redirect, token, username }

function lanAddress() {
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const n of nets[name]) {
      if (n.family === 'IPv4' && !n.internal) return n.address;
    }
  }
  return 'localhost';
}

function base64url(buf) {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function page(res, status, title, text) {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<body style="font:18px system-ui;background:#161512;color:#e4e0d9;padding:32px;max-width:520px;margin:auto">' +
    '<h1 style="font-size:28px">' + esc(title) + '</h1><p>' + esc(text) + '</p></body>');
}

function post(url, form) {
  return new Promise((resolve, reject) => {
    const body = new URLSearchParams(form).toString();
    const req = https.request(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body) }
    }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => {
        try { resolve({ status: res.statusCode, json: JSON.parse(data) }); } catch (e) { reject(e); }
      });
    });
    req.on('error', reject);
    req.end(body);
  });
}

function get(url, token) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' } }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => { try { resolve(JSON.parse(data)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
  const tv = (url.searchParams.get('tv') || '').replace(/[^a-z0-9]/gi, '').slice(0, 64);

  if (url.pathname === '/start' && tv) {
    const verifier = base64url(crypto.randomBytes(48));
    const challenge = base64url(crypto.createHash('sha256').update(verifier).digest());
    const redirect = 'http://' + req.headers.host + '/callback';
    sessions[tv] = { verifier, redirect };
    const auth = 'https://lichess.org/oauth?' + new URLSearchParams({
      response_type: 'code', client_id: CLIENT_ID, redirect_uri: redirect,
      code_challenge_method: 'S256', code_challenge: challenge, scope: SCOPES, state: tv
    });
    res.writeHead(302, { Location: auth });
    return res.end();
  }

  if (url.pathname === '/callback') {
    const state = (url.searchParams.get('state') || '').replace(/[^a-z0-9]/gi, '');
    const s = sessions[state];
    if (url.searchParams.get('error')) return page(res, 200, 'Not signed in', 'The request was declined on Lichess. You can close this page.');
    if (!s || !url.searchParams.get('code')) return page(res, 400, 'Something went wrong', 'Scan the code on the TV again.');
    try {
      const r = await post('https://lichess.org/api/token', {
        grant_type: 'authorization_code', code: url.searchParams.get('code'),
        code_verifier: s.verifier, redirect_uri: s.redirect, client_id: CLIENT_ID
      });
      if (!r.json.access_token) throw new Error('no token');
      const account = await get('https://lichess.org/api/account', r.json.access_token);
      s.token = r.json.access_token;
      s.username = account.username;
      console.log('Signed in as ' + account.username + ' — the TV will pick it up in a few seconds.');
      return page(res, 200, 'Signed in as ' + account.username, 'Look at your TV: it signs in by itself. You can close this page.');
    } catch (e) {
      console.error('Sign-in failed:', e.message);
      return page(res, 502, 'Sign-in failed', 'Lichess did not accept the sign-in. Scan the code on the TV again.');
    }
  }

  if (url.pathname === '/token' && tv) {
    const s = sessions[tv];
    res.writeHead(s && s.token ? 200 : 204, {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-store'
    });
    if (!s || !s.token) return res.end();
    res.end(JSON.stringify({ token: s.token, username: s.username }));
    delete sessions[tv];       // handed over once, then forgotten
    console.log('The TV is signed in. You can stop this helper with Ctrl-C.');
    setTimeout(() => process.exit(0), 3000);
    return;
  }

  page(res, 404, 'Lichess TV sign-in', 'Scan the QR code on the TV to sign in.');
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('Sign-in helper running on http://' + lanAddress() + ':' + PORT);
  console.log('On the TV: Browse → You, then scan the QR code with your phone.');
});
