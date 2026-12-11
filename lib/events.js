'use strict';
/* Server-sent events: pushes "something changed" pings so every screen stays live. */
const clients = new Set();
const PUBLIC_TYPES = new Set(['menu', 'site', 'order']);

function subscribe(req, res, isPublic) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.write('retry: 3000\n\n');
  const c = { res, isPublic };
  clients.add(c);
  const hb = setInterval(() => res.write(': hb\n\n'), 25000);
  req.on('close', () => { clearInterval(hb); clients.delete(c); });
}
function emit(type, data) {
  const msg = 'event: ' + type + '\ndata: ' + JSON.stringify(data || {}) + '\n\n';
  for (const c of clients) {
    if (c.isPublic && !PUBLIC_TYPES.has(type)) continue;
    try { c.res.write(msg); } catch (_) { clients.delete(c); }
  }
}
module.exports = { subscribe, emit };
