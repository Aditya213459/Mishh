'use strict';
/* A tiny Express-style HTTP layer built on Node's own http module.
   Zero npm dependencies, so `npm install` can never fail on Termux/Android. */
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.mp4': 'video/mp4', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.webmanifest': 'application/manifest+json' };
const COMPRESSIBLE = /^(text\/|application\/(javascript|json)|image\/svg)/;

function compile(p) {
  const keys = [];
  const re = new RegExp('^' + p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\/:([A-Za-z_]+)/g, (m, k) => { keys.push(k); return '/([^/]+)'; }) + '/?$');
  return { re, keys };
}

class Router {
  constructor() { this.layers = []; }
  use(a, ...rest) { typeof a === 'string' ? this.layers.push({ prefix: a, fns: rest }) : this.layers.push({ fns: [a, ...rest] }); return this; }
  _add(method, p, fns) { this.layers.push({ method, ...compile(p), fns }); return this; }
  handle(req, res, done) {
    let i = 0;
    const next = (err) => {
      const l = this.layers[i++];
      if (!l) return done(err);
      let sub = req.path;
      if (l.prefix !== undefined) {
        if (!(req.path === l.prefix || req.path.startsWith(l.prefix + '/'))) return next(err);
        sub = req.path.slice(l.prefix.length) || '/';
      } else if (l.method) {
        if (l.method !== req.method) return next(err);
        const m = l.re.exec(req.path);
        if (!m) return next(err);
        req.params = {}; l.keys.forEach((k, n) => { try { req.params[k] = decodeURIComponent(m[n + 1]); } catch (_) { req.params[k] = m[n + 1]; } });
      }
      let j = 0;
      const orig = req.path;
      if (l.prefix !== undefined) req.path = sub;
      const run = (e) => {
        const fn = l.fns[j++];
        if (!fn) { req.path = orig; return next(e); }
        const isErr = !fn.handle && fn.length === 4;
        if (e && !isErr) return run(e);
        if (!e && isErr) return run();
        try {
          if (fn.handle) fn.handle(req, res, run);
          else if (isErr) fn(e, req, res, run);
          else fn(req, res, run);
        } catch (x) { run(x); }
      };
      run(err);
    };
    next();
  }
}
['get', 'post', 'put', 'patch', 'delete'].forEach((m) => { Router.prototype[m] = function (p, ...fns) { return this._add(m.toUpperCase(), p, fns); }; });

function decorate(req, res) {
  const u = new URL(req.url, 'http://x');
  req.path = u.pathname; req.query = Object.fromEntries(u.searchParams); req.ip = req.socket.remoteAddress || ''; req.params = {}; req.id = req.headers['x-request-id'] || crypto.randomUUID();
  res.status = (n) => { res.statusCode = n; return res; };
  res.set = (k, v) => { if (typeof k === 'object') Object.entries(k).forEach(([a, b]) => res.setHeader(a, b)); else res.setHeader(k, v); return res; };
  res.type = (t) => { res.setHeader('Content-Type', t.includes('/') ? t : (MIME['.' + t] || 'text/plain')); return res; };
  res.send = (body, type) => {
    if (type) res.type(type);
    let buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body));
    const ct = String(res.getHeader('Content-Type') || '');
    if (buf.length > 1024 && COMPRESSIBLE.test(ct) && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) { buf = zlib.gzipSync(buf, { level: 5 }); res.setHeader('Content-Encoding', 'gzip'); res.setHeader('Vary', 'Accept-Encoding'); }
    res.setHeader('Content-Length', buf.length); res.end(req.method === 'HEAD' ? undefined : buf);
  };
  res.json = (o) => res.send(JSON.stringify(o), 'application/json; charset=utf-8');
  res.redirect = (to) => { res.statusCode = 302; res.setHeader('Location', to); res.end(); };
  res.sendFile = (file, opts) => sendFile(req, res, file, opts || {});
  res.download = (file, name) => { res.setHeader('Content-Disposition', 'attachment; filename="' + name + '"'); sendFile(req, res, file, { noCache: true }); };
}

const gzCache = new Map();
function sendFile(req, res, file, opts) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.statusCode = 404; return res.end('Not found'); }
    const ext = path.extname(file).toLowerCase(), type = MIME[ext] || 'application/octet-stream';
    const etag = '"' + st.size.toString(16) + '-' + Math.floor(st.mtimeMs).toString(16) + '"';
    res.setHeader('Content-Type', type); res.setHeader('ETag', etag); res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', opts.noCache ? 'no-store' : opts.maxAge ? 'public, max-age=' + opts.maxAge + ', immutable' : 'no-cache');
    if (req.headers['if-none-match'] === etag) { res.statusCode = 304; return res.end(); }
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    if (range && st.size) {
      let s = range[1] === '' ? Math.max(0, st.size - Number(range[2])) : Number(range[1]);
      let e = range[1] === '' || range[2] === '' ? st.size - 1 : Math.min(Number(range[2]), st.size - 1);
      if (s > e || s >= st.size) { res.statusCode = 416; res.setHeader('Content-Range', 'bytes */' + st.size); return res.end(); }
      res.statusCode = 206; res.setHeader('Content-Range', 'bytes ' + s + '-' + e + '/' + st.size); res.setHeader('Content-Length', e - s + 1);
      return req.method === 'HEAD' ? res.end() : fs.createReadStream(file, { start: s, end: e }).pipe(res);
    }
    if (st.size < 600000 && COMPRESSIBLE.test(type) && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
      let c = gzCache.get(file);
      if (!c || c.etag !== etag) { c = { etag, buf: zlib.gzipSync(fs.readFileSync(file), { level: 6 }) }; gzCache.set(file, c); }
      res.setHeader('Content-Encoding', 'gzip'); res.setHeader('Vary', 'Accept-Encoding'); res.setHeader('Content-Length', c.buf.length);
      return res.end(req.method === 'HEAD' ? undefined : c.buf);
    }
    res.setHeader('Content-Length', st.size);
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
  });
}
function serveStatic(dir, opts) {
  opts = opts || {};
  return (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const f = path.join(dir, path.normalize(decodeURIComponent(req.path)).replace(/^(\.\.[/\\])+/, ''));
    if (!f.startsWith(dir)) return next();
    fs.stat(f, (e, st) => (e || !st.isFile() ? next() : sendFile(req, res, f, opts)));
  };
}

function app() {
  const r = new Router();
  const server = http.createServer((req, res) => {
    decorate(req, res);
    res.setHeader('X-Request-Id', req.id);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Cache-Control', 'no-store');
    const fin = (err) => {
      if (res.headersSent) return res.end();
      if (err) { console.error('[request error]', req.id, err); return res.status(500).json({ ok: false, error: { code: 'INTERNAL_ERROR', message: 'Server error' }, message: 'Server error', requestId: req.id }); }
      res.status(404); req.path.startsWith('/api/') ? res.json({ ok: false, error: 'Not found' }) : res.send('<!doctype html><meta name=viewport content="width=device-width"><title>Not found</title><body style="font:16px system-ui;padding:40px"><h1>Page not found</h1><a href="/">Back to Mishhh</a>', 'text/html; charset=utf-8');
    };
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
      const chunks = []; let n = 0, dead = false;
      req.on('data', (c) => { n += c.length; if (n > 2e6 && !dead) { dead = true; res.status(413).json({ ok: false, error: 'Request too large' }); req.destroy(); } else chunks.push(c); });
      req.on('end', () => {
        if (dead) return;
        req.body = {};
        const raw = Buffer.concat(chunks).toString('utf8');
        if (raw && /json/.test(req.headers['content-type'] || '')) { try { req.body = JSON.parse(raw); } catch (_) { return res.status(400).json({ ok: false, error: 'Invalid request.' }); } }
        r.handle(req, res, fin);
      });
    } else { req.body = {}; r.handle(req, res, fin); }
  });
  r.listen = (...a) => server.listen(...a);
  r.server = server;
  return r;
}
module.exports = { Router, app, serveStatic, sendFile };
