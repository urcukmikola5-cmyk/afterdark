// AFTERDARK push: Cloudflare Worker. Хранит только адрес подписки, время и часовой пояс. Текст записей сюда не попадает.
const enc = new TextEncoder();
const b64u = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const keyId = async ep => [...new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(ep)))].map(x => x.toString(16).padStart(2, '0')).join('');

function localNow(tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date()).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, min: +p.hour * 60 + +p.minute };
}
const safeNow = tz => { try { return localNow(tz); } catch { return localNow('UTC'); } };

async function vapidJwt(env, aud) {
  const pub = unb64u(env.VAPID_PUBLIC);
  const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: b64u(pub.slice(1, 33)), y: b64u(pub.slice(33, 65)), d: env.VAPID_PRIVATE, ext: true }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const head = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const body = b64u(enc.encode(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 43200, sub: env.VAPID_SUBJECT })));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(head + '.' + body));
  return head + '.' + body + '.' + b64u(sig);
}

async function sendPush(env, endpoint) {
  const jwt = await vapidJwt(env, new URL(endpoint).origin);
  return fetch(endpoint, { method: 'POST', headers: { Authorization: `vapid t=${jwt}, k=${env.VAPID_PUBLIC}`, TTL: '3600', Urgency: 'normal', 'Content-Length': '0' } });
}

async function run(env) {
  let cursor;
  do {
    const l = await env.SUBS.list({ cursor });
    cursor = l.list_complete ? undefined : l.cursor;
    for (const k of l.keys) {
      const v = JSON.parse((await env.SUBS.get(k.name)) || 'null');
      if (!v) continue;
      const n = safeNow(v.tz), [h, m] = v.time.split(':').map(Number), at = h * 60 + m;
      if (n.min < at || n.min > at + 360 || v.last === n.date || v.seen === n.date) continue;
      const res = await sendPush(env, v.endpoint);
      if (res.status === 404 || res.status === 410) await env.SUBS.delete(k.name);
      else if (res.ok) { v.last = n.date; await env.SUBS.put(k.name, JSON.stringify(v)); }
    }
  } while (cursor);
}

export default {
  scheduled: (_e, env, ctx) => ctx.waitUntil(run(env)),
  async fetch(req, env) {
    const cors = { 'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN, 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', Vary: 'Origin' };
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

if (req.method === 'GET' && new URL(req.url).pathname === '/') {
  return new Response(JSON.stringify({
    status: 'online',
    service: 'AFTERDARK Push',
    endpoints: ['/subscribe', '/unsubscribe', '/seen']
  }), {
    headers: { ...cors, 'Content-Type': 'application/json' }
  });
}
    if (req.method !== 'POST' || req.headers.get('Origin') !== env.ALLOWED_ORIGIN) return new Response('forbidden', { status: 403, headers: cors });
    let b; try { b = await req.json(); } catch { return new Response('bad json', { status: 400, headers: cors }); }
    const ep = b && b.endpoint;
    if (typeof ep !== 'string' || ep.length > 1000 || !ep.startsWith('https://')) return new Response('bad endpoint', { status: 400, headers: cors });
    const id = await keyId(ep), path = new URL(req.url).pathname;
    if (path === '/subscribe') {
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(b.time || '')) return new Response('bad time', { status: 400, headers: cors });
      const old = JSON.parse((await env.SUBS.get(id)) || 'null') || {};
      const tz = typeof b.tz === 'string' ? b.tz : 'UTC', n = safeNow(tz);
      await env.SUBS.put(id, JSON.stringify({ endpoint: ep, time: b.time, tz, last: b.skipToday ? n.date : old.last, seen: old.seen }));
    } else if (path === '/unsubscribe') await env.SUBS.delete(id);
    else if (path === '/seen') {
      const v = JSON.parse((await env.SUBS.get(id)) || 'null');
      if (v) { v.seen = safeNow(v.tz).date; await env.SUBS.put(id, JSON.stringify(v)); }
    } else return new Response('not found', { status: 404, headers: cors });
    return new Response('ok', { headers: cors });
  }
};
