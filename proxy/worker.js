const GD = "https://www.boomlings.com/database/";
const PAGES = {
  "getGJLevels21.php": 300,
  "downloadGJLevel22.php": 86400,
  "getGJSongInfo.php": 604800,
  "getGJDailyLevel.php": 1800,
};
const SONG_HOSTS = [/(^|\.)ngfiles\.com$/, /(^|\.)newgrounds\.com$/, /^geometrydashfiles\.b-cdn\.net$/, /^geometrydashcontent\.b-cdn\.net$/];
const SONG_TTL = 2592000;
const LEVEL_KV_TTL = 1209600;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Expose-Headers": "X-Body-Length, X-Proxy-Cache",
};

const reply = (body, status, extra = {}) => new Response(body, { status, headers: { ...cors, ...extra } });

async function sha(text) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function ttlFor(page, body) {
  if (/levelID=-\d|type=2[123]/.test(body)) return Math.min(PAGES[page], 1800);
  return PAGES[page];
}

async function viaCache(ctx, key, ttl, fetcher) {
  const cache = caches.default;
  const hit = await cache.match(key);
  if (hit) {
    const r = new Response(hit.body, hit);
    r.headers.set("X-Proxy-Cache", "HIT");
    return r;
  }
  const res = await fetcher();
  if (!res.ok) return reply(await res.text(), res.status, { "X-Proxy-Cache": "MISS" });
  const buf = await res.arrayBuffer();
  const text = res.headers.get("Content-Type")?.startsWith("text") || !res.headers.get("Content-Type") ? new TextDecoder().decode(buf) : null;
  if (text !== null && /^\s*</.test(text)) return reply("blocked by the GD server", 502, { "X-Proxy-Cache": "MISS" });
  const good = text === null || (text !== "-1" && text.trim() !== "" && !/^error code/i.test(text));
  const headers = { ...cors, "Content-Type": res.headers.get("Content-Type") || "text/plain", "Cache-Control": `public, max-age=${ttl}`, "X-Body-Length": String(buf.byteLength) };
  if (good) ctx.waitUntil(cache.put(key, new Response(buf.slice(0), { headers })));
  return new Response(buf, { status: 200, headers: { ...headers, "X-Proxy-Cache": "MISS" } });
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === "OPTIONS") return reply(null, 204);
    const reqUrl = new URL(request.url);
    const pathPage = reqUrl.pathname.slice(1);
    if (pathPage && !(pathPage in PAGES)) return reply("not allowed", 403);
    const target = pathPage ? GD + pathPage : reqUrl.searchParams.get("url");
    if (!target) return reply("missing url", 400);
    let u;
    try { u = new URL(target); } catch (e) { return reply("bad url", 400); }

    if (target.startsWith(GD)) {
      const page = target.slice(GD.length);
      if (!(page in PAGES) || request.method !== "POST") return reply("not allowed", 403);
      const body = (await request.text()).slice(0, 2000);
      const keyBody = body.replace(/(^|&)secret=[^&]*/, "");
      const key = new Request(`https://cache.local/gd/${page}/${await sha(keyBody)}`);
      const direct = () => fetch(GD + page, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "" },
        body,
      });
      const relayed = async () => {
        if (!env.RELAY_URL || !env.RELAY_KEY) return direct();
        try {
          const r = await fetch(`${env.RELAY_URL}?page=${encodeURIComponent(page)}`, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded", "Accept-Encoding": "br", "X-Relay-Key": env.RELAY_KEY },
            body,
          });
          if (r.ok) return r;
        } catch (e) {}
        return direct();
      };
      const shared = async () => {
        if (!env.LEVELS || page !== "downloadGJLevel22.php" || /levelID=-/.test(body)) return relayed();
        const kvKey = `${page}/${await sha(keyBody)}`;
        let stored = null;
        try { stored = await env.LEVELS.get(kvKey); } catch (e) {}
        if (stored) return new Response(stored, { headers: { "Content-Type": "text/plain" } });
        const r = await relayed();
        if (!r.ok) return r;
        const text = await r.text();
        if (text !== "-1" && text.trim() !== "" && !/^\s*</.test(text) && !/^error code/i.test(text)) {
          ctx.waitUntil(env.LEVELS.put(kvKey, text, { expirationTtl: LEVEL_KV_TTL }).catch(() => {}));
        }
        return new Response(text, { headers: { "Content-Type": "text/plain" } });
      };
      return viaCache(ctx, key, ttlFor(page, body), shared);
    }

    if (u.protocol === "https:" && SONG_HOSTS.some((h) => h.test(u.hostname)) && request.method === "GET") {
      const key = new Request(`https://cache.local/song/${await sha(target)}`);
      return viaCache(ctx, key, SONG_TTL, () => fetch(target));
    }

    return reply("not allowed", 403);
  },
};
