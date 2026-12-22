import { AppError } from "./errors"

export const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID",
  "Access-Control-Expose-Headers": "Mcp-Session-Id, WWW-Authenticate",
}

export const preflight = () => new Response(null, { status: 204, headers: CORS })

export function fail(e: unknown) {
  if (e instanceof AppError) return Response.json({ error: e.message }, { status: e.status })
  console.error(e)
  return Response.json({ error: "Something went wrong" }, { status: 500 })
}

export const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

/** Small server-rendered pages (sign-in, consent, unsubscribe). */
export function htmlPage(title: string, body: string, status = 200, wide = false) {
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>${escapeHtml(title)}</title>
<style>
:root{--bg:#f3f5f9;--card:#fff;--ink:#14213d;--soft:#5a6478;--line:#c9cfdc;--blue:#2a47d9;--on:#fff}
@media(prefers-color-scheme:dark){:root{--bg:#111827;--card:#192235;--ink:#e8ebf3;--soft:#a0a9bd;--line:#3b4866;--blue:#6f86ff;--on:#0d1426}}
*{box-sizing:border-box}body{font:16px/1.55 ui-sans-serif,system-ui,sans-serif;margin:0;background:var(--bg);color:var(--ink);padding:8vh 1rem 3rem}
main{max-width:${wide ? "46rem" : "26rem"};margin:auto;background:var(--card);border:1px solid var(--line);border-radius:1rem;overflow:hidden}
main>div{padding:1.75rem}i.air{display:block;height:.4rem;background:repeating-linear-gradient(135deg,#c4362a 0 10px,transparent 10px 16px,#2a47d9 16px 26px,transparent 26px 32px)}
.brand{font-weight:800;font-size:.95rem;margin:0 0 1.25rem;color:var(--soft)}h1{font-size:1.45rem;letter-spacing:-.02em;margin:0 0 .75rem}
input,button{font:inherit;width:100%;padding:.65rem .8rem;border-radius:.6rem;border:1px solid var(--line);background:var(--card);color:var(--ink);margin:.3rem 0}
button{background:var(--blue);border-color:var(--blue);color:var(--on);font-weight:600;cursor:pointer}button.alt{background:transparent;border-color:var(--line);color:var(--ink)}
a{color:var(--blue)}small{color:var(--soft)}code{font-size:.875em;word-break:break-all}
</style>
<main><i class="air"></i><div><p class="brand">Jidout</p><h1>${escapeHtml(title)}</h1>${body}</div></main></html>`,
    { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Frame-Options": "DENY", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'" } }
  )
}

export function cookie(req: Request, name: string) {
  return req.headers.get("cookie")?.split(";").map((c) => c.trim().split("=")).find(([k]) => k === name)?.[1]
}

/** Browser requests that change things must come from our own pages. */
export function sameOrigin(req: Request, appUrl: string) {
  const origin = req.headers.get("origin")
  return !origin || origin === new URL(appUrl).origin || origin === new URL(req.url).origin
}

export const bearer = (req: Request) => req.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1] ?? null
