import type { VercelRequest, VercelResponse } from "@vercel/node";
import { hostedAdmin } from "../server/reportHttp.js";
import { equal } from "../server/reportSecurity.js";

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader("Cache-Control", "no-store");
  const secret = process.env.CRON_SECRET;
  if (req.method !== "GET" || !secret || !equal(req.headers.authorization ?? "", "Bearer " + secret))
    return res.status(401).end();
  try {
    const service = hostedAdmin();
    await service.init();
    await service.purge();
    return res.status(204).end();
  } catch {
    return res.status(503).end();
  }
}
