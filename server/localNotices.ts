import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { sanitizeNotices } from "./notices.js";
import { check, ReportError } from "./reportSecurity.js";

const types = { jpg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp" };
function extension(bytes: Buffer) {
  const head = bytes.subarray(0, 12).toString("hex");
  if (head.startsWith("ffd8ff")) return "jpg";
  if (head.startsWith("89504e470d0a1a0a")) return "png";
  if (head.startsWith("474946383761") || head.startsWith("474946383961")) return "gif";
  if (head.startsWith("52494646") && head.endsWith("57454250")) return "webp";
  throw new ReportError(400, "지원하지 않는 이미지입니다.");
}
async function read(req: IncomingMessage, limit: number) {
  let length = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    length += chunk.length;
    check(length <= limit, 413, "파일 용량을 확인해 주세요.");
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

// Keep all development changes away from the live notice store.
export function localNotices(databaseUrl: string, isAdmin: (req: IncomingMessage) => Promise<boolean>) {
  const dir = dirname(fileURLToPath(databaseUrl)),
    path = join(dir, "notices.json"),
    images = join(dir, "notice-images");
  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (
      !["/api/notices", "/api/admin/upload"].includes(url.pathname) &&
      !url.pathname.startsWith("/api/notice-images/")
    )
      return next();
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    try {
      if (url.pathname.startsWith("/api/notice-images/")) {
        const match = /^\/api\/notice-images\/([a-f0-9-]{36}\.(jpg|png|gif|webp))$/.exec(url.pathname);
        check(req.method === "GET" && match, 404);
        const bytes = await readFile(join(images, match[1]));
        res.setHeader("Content-Type", types[match[2] as keyof typeof types]);
        res.end(bytes);
        return;
      }
      const include = url.searchParams.get("includeUnpublished") === "1";
      if (req.method !== "GET" || include) check(await isAdmin(req), 401, "관리자 로그인이 필요합니다.");
      if (url.pathname === "/api/admin/upload") {
        check(req.method === "POST", 405);
        const bytes = await read(req, 8 * 1024 * 1024),
          name = randomUUID() + "." + extension(bytes);
        await mkdir(images, { recursive: true, mode: 0o700 });
        await writeFile(join(images, name), bytes, { flag: "wx", mode: 0o600 });
        res.end(JSON.stringify({ url: "/api/notice-images/" + name }));
        return;
      }
      if (req.method === "GET") {
        const text = await readFile(path, "utf8").catch((e) => {
          if (e.code === "ENOENT") return null;
          throw e;
        });
        const posts = text === null ? null : sanitizeNotices(JSON.parse(text));
        res.end(JSON.stringify({ posts: include ? posts : posts?.filter((p) => p.published) }));
        return;
      }
      check(req.method === "PUT", 405);
      const posts = sanitizeNotices(JSON.parse((await read(req, 16 * 1024 * 1024)).toString("utf8")).posts);
      const temporary = path + "." + randomUUID();
      await writeFile(temporary, JSON.stringify(posts), { mode: 0o600 });
      await rename(temporary, path);
      res.end(JSON.stringify({ posts }));
    } catch (e) {
      res.statusCode = e instanceof ReportError ? e.status : 503;
      res.end(
        JSON.stringify({ error: e instanceof ReportError ? e.code : "로컬 공지사항을 처리하지 못했습니다." }),
      );
    }
  };
}
