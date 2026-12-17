// @ts-nocheck
// Sends Resibo's reminders: bills, loans and utang coming due, sweldo day, and when money will run short.
// Runs on Supabase every morning. It needs no secrets: it makes its own signing keys the first time.
// In the function's settings, turn OFF "Verify JWT". This code checks every caller itself.
import { createClient } from "npm:@supabase/supabase-js@2.119.2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (status, body) => Response.json(body, { status, headers: CORS });

/* ---------- what to say. The money rules are the same as in index.html. ---------- */
const iso = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
const at = (s) => new Date(+s.slice(0, 4), s.slice(5, 7) - 1, +(s.slice(8, 10) || 1));
const plusD = (s, n) => { const d = at(s); d.setDate(d.getDate() + n); return iso(d); };
const gapD = (a, b) => Math.round((at(b) - at(a)) / 864e5);
const addMo = (m, n) => iso(new Date(+m.slice(0, 4), m.slice(5, 7) - 1 + n, 1)).slice(0, 7);
const dueOn = (m, day) => m + "-" + String(Math.min(day, new Date(+m.slice(0, 4), +m.slice(5, 7), 0).getDate())).padStart(2, "0");
const peso = (c) => "₱" + (Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nice = (d) => at(d).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });

function book(docs) {
  const plan = docs.plan ?? {}, cfg = plan.cfg ?? null, best = {};
  const accts = Object.values(docs.accounts ?? {}).filter(Boolean), pl = Object.values(plan).filter((v) => v?.id);
  const bills = pl.filter((v) => !v.k || v.k === "loan" || v.k === "ins"), goals = pl.filter((v) => v.k === "goal");
  for (const k in docs) if (k.startsWith("m-")) for (const t of Object.values(docs[k] ?? {})) if (t && (!best[t.id] || best[t.id].u < t.u)) best[t.id] = t;
  const tx = Object.values(best);
  const eff = (t, id) => (t.a === id ? (t.ty === "i" || t.ty === "r" || t.ty === "u" && t.dir === "owe" ? t.c : -t.c) : 0) + ("tg".includes(t.ty) && t.b === id ? t.c : 0);
  const bal = (a) => a.o + tx.reduce((s, t) => s + eff(t, a.id), 0);
  const mine = (t) => t.kkb ? t.kkb.me : t.c, spends = (t) => t.ty === "e" || t.ty === "u" && !!t.cat;
  const saved = (g) => g.o + tx.reduce((s, t) => s + (t.ty === "g" && t.goal === g.id ? (t.dir === "in" ? t.c : -t.c) : 0), 0);
  const repaid = (id) => tx.reduce((s, t) => s + ("rp".includes(t.ty) && t.ref === id ? t.c : 0), 0);
  function unpaid(b, until) {
    const out = [];
    if (b.k === "ins") {
      for (let m = b.f, d; (d = dueOn(m, b.day)) < until && (!b.by || d <= b.by); m = addMo(m, b.ev)) if (!tx.some((t) => t.bill === b.id && t.per === m)) out.push({ b, per: m, d });
      return out;
    }
    for (let m = b.f || b.s.slice(0, 7), i = 0; i < (b.f ? b.left : 1e4) && dueOn(m, b.day) < until; i++, m = addMo(m, 1)) {
      const d = dueOn(m, b.day);
      if ((b.f || d >= b.s) && !tx.some((t) => t.bill === b.id && t.per === m)) out.push({ b, per: m, d });
    }
    return out;
  }
  const debts = (until) => tx.filter((t) => t.ty === "u" && t.dir === "owe" && t.due && t.due < until).map((t) => ({ t, d: t.due, c: t.c - repaid(t.id) })).filter((x) => x.c > 0);
  function paydays(from, to) {
    if (!cfg) return [];
    const out = [];
    if (cfg.k === "w") { for (let d = from; d <= to; d = plusD(d, 1)) if (at(d).getDay() === cfg.wd) out.push(d); }
    else for (let m = addMo(from.slice(0, 7), -1); m <= addMo(to.slice(0, 7), 1); m = addMo(m, 1)) for (const day of cfg.days) {
      let d = dueOn(m, day); const w = at(d).getDay();
      if (cfg.fri && (w === 6 || w === 0)) d = plusD(d, w ? -1 : -2);
      if (d >= from && d <= to) out.push(d);
    }
    return [...new Set(out)].sort();
  }
  const waiting = (d) => cfg.got !== d && !tx.some((t) => t.ty === "i" && t.cat === "Salary" && t.d >= plusD(d, -3) && t.d <= d);
  function everyday(now) {
    if (cfg?.day) return cfg.day;
    const l = tx.filter((t) => spends(t) && !t.bill && t.d < now && t.d >= plusD(now, -30)); if (!l.length) return 0;
    const n = gapD(l.reduce((m, t) => t.d < m ? t.d : m, now), now);
    /* a single big purchase that isn't a repeat doesn't count as a habit, same as in the app */
    const all = l.reduce((s, t) => s + mine(t), 0), steady = ["Rent and home", "Bills and utilities", "Loan payments", "Education"];
    const odd = l.length < 10 ? [] : l.filter((t) => mine(t) > all / 4 && !steady.includes(t.cat) && !tx.some((x) => x !== t && spends(x) && x.cat === t.cat && x.d < now && x.d >= plusD(now, -75) && mine(x) >= mine(t) / 2));
    return n < 7 ? 0 : Math.round((all - odd.reduce((s, t) => s + mine(t), 0)) / n);
  }
  /* the first of the next 60 days when money runs out, and how deep it gets before the next sweldo */
  function forecast(now) {
    const end = plusD(now, 60), stop = plusD(end, 1), use = accts.filter((a) => !a.gone && !a.card && !(cfg?.out || []).includes(a.id)), ids = use.map((a) => a.id), by = {}, pay = [];
    const add = (d, c) => { d = d < now ? now : d; by[d] = (by[d] || 0) + c; };
    for (const b of bills) for (const u of unpaid(b, stop)) add(u.d, -b.c);
    for (const x of debts(stop)) add(x.d, -x.c);
    if (cfg?.pay) for (const d of paydays(now, end)) if (waiting(d)) { add(d, cfg.pay); pay.push(d); }
    const D = everyday(now), spent = tx.filter((t) => spends(t) && t.d === now && !t.bill).reduce((s, t) => s + mine(t), 0), pts = [];
    let c = use.reduce((s, a) => s + bal(a), 0) - goals.filter((g) => ids.includes(g.a)).reduce((s, g) => s + Math.max(0, saved(g)), 0) - (cfg?.keep || 0);
    for (let i = 0; i <= 60; i++) { c -= i ? D : Math.max(0, D - spent); c += by[plusD(now, i)] || 0; pts.push(c); }
    const first = pts.findIndex((v) => v < 0), next = first < 0 ? "" : pay.find((d) => d > plusD(now, first));
    return { first, gap: first < 0 ? 0 : -(next ? Math.min(...pts.filter((_, i) => i >= first && plusD(now, i) < next)) : pts[first]) };
  }
  return { cfg, bills, unpaid, debts, paydays, waiting, forecast, prefs: { days: [3, 0], pay: true, short: true, ...(plan.notify ?? {}) } };
}

/* today's reminders, or none */
function reminders(docs, now) {
  const B = book(docs), P = B.prefs, out = [];
  const due = (name, c, d) => {
    const n = gapD(now, d), late = n < 0;
    if (late ? n === -1 || n % 7 === 0 : P.days.includes(n)) out.push({ t: name + (late ? " is overdue" : n ? n === 1 ? " is due tomorrow" : ` is due in ${n} days` : " is due today"), b: peso(c) + (late ? ", was due " : ", ") + nice(d), d });
  };
  const soon = plusD(now, 8);
  for (const b of B.bills) { const u = B.unpaid(b, soon), late = u.filter((x) => x.d < now); if (late.length) due(b.n, b.c * late.length, late[0].d); for (const x of u) if (x.d >= now) due(b.n, b.c, x.d); }
  for (const x of B.debts(soon)) due("Utang to " + x.t.who, x.c, x.d);
  out.sort((a, b) => a.d.localeCompare(b.d));
  if (P.pay && B.paydays(now, now).length && B.waiting(now)) out.push({ t: "It’s sweldo day", b: "Did it come in? Open Resibo to log it." });
  if (P.short && B.cfg?.pay && (out.length || at(now).getDay() === 1)) {
    const { first: i, gap } = B.forecast(now);
    if (i >= 0 && i <= 14) out.push({ t: "Kulang: you’ll run short " + (i ? "on " + nice(plusD(now, i)) : "today"), b: "Short by " + peso(gap) + ". See Kaya ba? in Resibo." });
  }
  return out;
}
function message(l) {
  if (!l.length) return null;
  if (l.length === 1) return { title: l[0].t, body: l[0].b };
  return { title: l.length + " reminders today", body: l.slice(0, 5).map((x) => x.t + (/^₱/.test(x.b) ? ", " + x.b.split(", ")[0] : "")).join("\n") + (l.length > 5 ? `\nand ${l.length - 5} more` : "") };
}

/* ---------- sending, as set out in RFC 8291 (locked so only your phone can read it) and RFC 8292 (signed) ---------- */
const enc = new TextEncoder();
const join = (...l) => { const o = new Uint8Array(l.reduce((s, x) => s + x.length, 0)); let i = 0; for (const x of l) { o.set(x, i); i += x.length; } return o; };
const b64 = (u) => btoa(String.fromCharCode(...u)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const un64 = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const EC = { name: "ECDH", namedCurve: "P-256" };
async function hkdf(salt, key, info, len) {
  const k = await crypto.subtle.importKey("raw", key, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, k, len * 8));
}
async function lock(text, p256dh, auth, pair, salt = crypto.getRandomValues(new Uint8Array(16))) {
  pair ??= await crypto.subtle.generateKey(EC, true, ["deriveBits"]);
  const ua = un64(p256dh), me = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const both = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: await crypto.subtle.importKey("raw", ua, EC, false, []) }, pair.privateKey, 256));
  const ikm = await hkdf(un64(auth), both, join(enc.encode("WebPush: info\0"), ua, me), 32);
  const key = await crypto.subtle.importKey("raw", await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16), "AES-GCM", false, ["encrypt"]);
  const iv = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, join(enc.encode(text), new Uint8Array([2]))));
  return join(salt, new Uint8Array([0, 0, 16, 0, 65]), me, body);
}
async function pass(endpoint, keys, now = Date.now()) {
  const key = await crypto.subtle.importKey("jwk", keys.private_key, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const part = (o) => b64(enc.encode(JSON.stringify(o)));
  const head = part({ typ: "JWT", alg: "ES256" }) + "." + part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 43200, sub: new URL(keys.url).origin });
  return `vapid t=${head}.${b64(new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(head))))}, k=${keys.public_key}`;
}
/* the number of phones it reached */
async function send(db, keys, subs, msg) {
  let sent = 0;
  for (const s of subs) {
    try {
      const r = await fetch(s.endpoint, { method: "POST", redirect: "error", signal: AbortSignal.timeout(15000), headers: { Authorization: await pass(s.endpoint, keys), "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: "43200", Urgency: "high" }, body: await lock(JSON.stringify(msg), s.p256dh, s.auth) });
      if (r.ok) sent++;
      else if (r.status === 404 || r.status === 410) await db.from("push_subs").delete().eq("endpoint", s.endpoint);
      else console.error("push refused", new URL(s.endpoint).host, r.status, (await r.text()).slice(0, 200));
    } catch (e) { console.error("push failed", e?.name); }
  }
  return sent;
}

function secretKey() {
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}"), key = keys.default ?? Object.values(keys)[0];
    if (typeof key === "string") return key;
  } catch { /* fall back to the older key */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
}
async function getKeys(db, make) {
  const read = async () => { const { data, error } = await db.from("push_keys").select("*").maybeSingle(); if (error) throw error; return data; };
  const old = await read(); if (old || !make) return old;
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const { kty, crv, x, y, d } = await crypto.subtle.exportKey("jwk", pair.privateKey);
  await db.from("push_keys").upsert({ id: 1, url: Deno.env.get("SUPABASE_URL") + "/functions/v1/remind", public_key: b64(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey))), private_key: { kty, crv, x, y, d } }, { onConflict: "id", ignoreDuplicates: true });
  return await read();
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return reply(405, { code: "invalid_request" });
  const db = createClient(Deno.env.get("SUPABASE_URL"), secretKey(), { auth: { persistSession: false, autoRefreshToken: false } });
  const act = (await req.json().catch(() => null))?.act;
  try {
    if (act === "run" || act === "ping") {
      const keys = await getKeys(db, false);
      if (!keys || req.headers.get("x-resibo") !== keys.token) return reply(401, { code: "not_allowed" });
      if (act === "ping") return reply(200, { ok: true });
      const now = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
      const { data: subs, error } = await db.from("push_subs").select("*"); if (error) throw error;
      let people = 0;
      for (const id of new Set(subs.map((s) => s.user_id))) {
        try {
          const { data: rows, error } = await db.from("docs").select("id,items").eq("user_id", id); if (error) throw error;
          const msg = message(reminders(Object.fromEntries(rows.map((r) => [r.id, r.items])), now)); if (!msg) continue;
          // Claim today first, so two runs can't both send. Give it back if nothing got through.
          const { data: mine, error: e2 } = await db.from("push_log").upsert({ user_id: id, day: now }, { onConflict: "user_id,day", ignoreDuplicates: true }).select(); if (e2) throw e2;
          if (!mine.length) continue;
          if (await send(db, keys, subs.filter((s) => s.user_id === id), msg)) people++;
          else await db.from("push_log").delete().eq("user_id", id).eq("day", now);
        } catch (e) { console.error("reminder failed", e?.message); }
      }
      await db.from("push_log").delete().lt("day", plusD(now, -30));
      return reply(200, { people });
    }
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: who } = token ? await db.auth.getUser(token) : { data: { user: null } };
    if (!who?.user) return reply(401, { code: "session_expired" });
    if (act === "key") return reply(200, { key: (await getKeys(db, true)).public_key });
    if (act === "test") {
      const { data: subs, error } = await db.from("push_subs").select("*").eq("user_id", who.user.id); if (error) throw error;
      const keys = await getKeys(db, true);
      // Call itself the way the morning schedule does. A 401 means "Verify JWT" is still on.
      const r = await fetch(keys.url, { method: "POST", signal: AbortSignal.timeout(15000), headers: { "Content-Type": "application/json", "x-resibo": keys.token }, body: '{"act":"ping"}' }).catch(() => null);
      await r?.body?.cancel();
      return reply(200, { morning: r?.status !== 401, sent: await send(db, keys, subs, { title: "Resibo notifications work", body: "Your reminders arrive a little after 8 in the morning." }) });
    }
    return reply(400, { code: "invalid_request" });
  } catch (e) {
    console.error("remind", e?.message);
    return reply(500, { code: /push_|relation|schema cache/.test(e?.message ?? "") ? "no_table" : "upstream_error" });
  }
});
