import type { VercelRequest, VercelResponse } from "@vercel/node";
import { hostedAdmin } from "../server/reportHttp.js";

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    await hostedAdmin().handle(req, res);
  } catch {
    res.setHeader("Cache-Control", "no-store");
    res.status(503).json({ error: "unavailable" });
  }
}
