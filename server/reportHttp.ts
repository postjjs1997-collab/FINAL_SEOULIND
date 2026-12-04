import type { IncomingMessage, ServerResponse } from "node:http";
import { createReports } from "./reports.js";
import { check, ReportError } from "./reportSecurity.js";
import { hostedConfig, type ReportConfig } from "./reportConfig.js";

const maxBody = 4_250_000;
async function readBody(req: IncomingMessage & { body?: unknown }) {
  check(Number(req.headers["content-length"] ?? 0) <= maxBody, 413, "files");
  let body = req.body;
  if (body === undefined) {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      check(size <= maxBody, 413, "files");
      chunks.push(Buffer.from(chunk));
    }
    body = Buffer.concat(chunks).toString("utf8");
  }
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch {
      throw new ReportError(400, "invalid");
    }
  }
  check(body && typeof body === "object" && !Array.isArray(body));
  return body as Record<string, unknown>;
}
export function reportHttp(config: ReportConfig) {
  const service = createReports(config),
    secure = !!config.origin;
  const cookie = secure ? "__Host-si_report" : "si_report_local";
  const readToken = (req: IncomingMessage) =>
    req.headers.cookie
      ?.split(";")
      .map((c) => c.trim())
      .find((c) => c.startsWith(cookie + "="))
      ?.slice(cookie.length + 1) ?? "";
  function validHost(req: IncomingMessage) {
    return (
      secure ||
      (/^(127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(req.headers.host ?? "") &&
        ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress ?? ""))
    );
  }
  const origin = (req: IncomingMessage) => config.origin ?? "http://" + req.headers.host;
  async function isAdmin(req: IncomingMessage) {
    if (!validHost(req) || req.headers["sec-fetch-site"] === "cross-site") return false;
    if ((req.method !== "GET" || req.headers.origin) && req.headers.origin !== origin(req)) return false;
    const token = readToken(req);
    if (!token) return false;
    await service.init();
    return Boolean(await service.session({ token }));
  }
  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
    try {
      check(req.method === "POST", 405);
      check(validHost(req) && req.headers.origin === origin(req) && req.headers["x-si-report"] === "1", 403);
      check(req.headers["content-type"]?.split(";")[0].trim() === "application/json", 415);
      const token = readToken(req);
      const client = secure
        ? String(req.headers["x-real-ip"] ?? req.socket.remoteAddress)
        : String(req.socket.remoteAddress);
      const result = await service.handle(await readBody(req), {
        token,
        client,
        cookie: (value, age) => {
          res.setHeader(
            "Set-Cookie",
            cookie +
              "=" +
              value +
              "; Path=/; HttpOnly; SameSite=Strict; Max-Age=" +
              age +
              (secure ? "; Secure" : ""),
          );
        },
      });
      res.statusCode = 200;
      res.end(JSON.stringify(result));
    } catch (e) {
      res.statusCode = e instanceof ReportError ? e.status : 503;
      res.end(JSON.stringify({ error: e instanceof ReportError ? e.code : "unavailable" }));
    }
  };
  return { handle, isAdmin, init: service.init, close: service.close, purge: service.purge };
}

let hosted: ReturnType<typeof reportHttp> | undefined;
export function hostedAdmin() {
  return (hosted ??= reportHttp(hostedConfig()));
}
