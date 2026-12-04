const GD = "https://www.boomlings.com/database/";
const PAGES = new Set(["getGJLevels21.php", "downloadGJLevel22.php", "getGJSongInfo.php", "getGJDailyLevel.php"]);

export async function POST(request) {
  const key = process.env.RELAY_KEY || "";
  if (!key || request.headers.get("x-relay-key") !== key) return new Response("forbidden", { status: 403 });
  const page = new URL(request.url).searchParams.get("page") || "";
  if (!PAGES.has(page)) return new Response("not allowed", { status: 403 });
  const body = (await request.text()).slice(0, 2000);
  const r = await fetch(GD + page, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "" },
    body,
  });
  return new Response(await r.text(), { status: r.status, headers: { "Content-Type": "text/plain" } });
}

export function GET() {
  return new Response("not allowed", { status: 405 });
}
