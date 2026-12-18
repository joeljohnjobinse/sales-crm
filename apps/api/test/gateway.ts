// Test-only stand-in for Supabase: answers /auth/v1/user and forwards /rest/v1 to PostgREST.
import { createHmac } from "node:crypto";
import http from "node:http";

const secret = process.env.JWT_SECRET!;
const target = Number(process.env.POSTGREST_PORT);

function verify(token: string): { sub: string; email?: string } | null {
  const [h, p, sig] = token.split(".");
  if (!sig) return null;
  const good = createHmac("sha256", secret).update(`${h}.${p}`).digest("base64url");
  if (good !== sig) return null;
  const claims = JSON.parse(Buffer.from(p, "base64url").toString());
  return claims.exp * 1000 > Date.now() ? claims : null;
}

http.createServer((req, res) => {
  const url = req.url ?? "";
  if (url.startsWith("/auth/v1/user")) {
    const claims = verify((req.headers.authorization ?? "").replace(/^Bearer /, ""));
    res.setHeader("content-type", "application/json");
    if (!claims) { res.statusCode = 401; return res.end('{"message":"invalid token"}'); }
    return res.end(JSON.stringify({ id: claims.sub, email: claims.email, aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() }));
  }
  const proxied = http.request({ host: "127.0.0.1", port: target, path: url.replace(/^\/rest\/v1/, ""), method: req.method, headers: req.headers }, (r) => {
    res.writeHead(r.statusCode ?? 502, r.headers); r.pipe(res);
  });
  proxied.on("error", () => { res.statusCode = 502; res.end(); });
  req.pipe(proxied);
}).listen(Number(process.env.GATEWAY_PORT));
