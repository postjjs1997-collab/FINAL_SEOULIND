import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  scrypt,
  timingSafeEqual,
} from "node:crypto";
import { promisify } from "node:util";
import { TOTP, Secret } from "otpauth";
import { maxBytes, maxFiles, minPassword, type Upload } from "../src/data/reportTypes.js";
export class ReportError extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(code);
  }
}
export function check(ok: unknown, status = 400, code = "invalid"): asserts ok {
  if (!ok) throw new ReportError(status, code);
}
export function field(value: unknown, max: number, optional = false) {
  check(typeof value === "string" && value.length <= max && !value.includes("\0"));
  const s = value.trim();
  check(optional || s.length);
  return s;
}
export function password(value: unknown) {
  check(typeof value === "string" && value.trim().length >= minPassword && value.length <= 128);
  return value;
}
export function equal(a: string, b: string) {
  const x = Buffer.from(a),
    y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
const derive = promisify(scrypt);
export async function hashPassword(value: string, salt = randomBytes(16).toString("hex")) {
  const hash = (await derive(value, salt, 64)) as Buffer;
  return salt + ":" + hash.toString("hex");
}
export async function matches(value: string, stored: string) {
  const actual = await hashPassword(value, stored.split(":")[0] || "missing");
  return equal(actual, stored);
}
export const digest = (s: string) => createHash("sha256").update(s).digest("hex");
export const keyed = (key: Buffer, s: string) => createHmac("sha256", key).update(s).digest("hex");
export function seal(key: Buffer, context: string, data: unknown) {
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(context));
  return Buffer.concat([
    iv,
    cipher.update(JSON.stringify(data), "utf8"),
    cipher.final(),
    cipher.getAuthTag(),
  ]).toString("base64");
}
export function open<T>(key: Buffer, context: string, value: unknown): T {
  const buf = Buffer.from(String(value), "base64"),
    cipher = createDecipheriv("aes-256-gcm", key, buf.subarray(0, 12));
  cipher.setAAD(Buffer.from(context));
  cipher.setAuthTag(buf.subarray(-16));
  return JSON.parse(Buffer.concat([cipher.update(buf.subarray(12, -16)), cipher.final()]).toString("utf8")) as T;
}
export function otp(user: string, secret?: string) {
  return new TOTP({
    issuer: "Seoul Industry Reports",
    label: user,
    secret: secret ? Secret.fromBase32(secret) : new Secret({ size: 20 }),
  });
}
export function counter(user: string, secret: string, code: unknown) {
  check(typeof code === "string" && /^\d{6}$/.test(code), 401, "auth");
  const timestamp = Date.now(),
    delta = otp(user, secret).validate({ token: code, window: 1, timestamp });
  check(delta !== null, 401, "auth");
  return Math.floor(timestamp / 30000) + delta;
}
export function uploads(input: unknown): Upload[] {
  check(Array.isArray(input) && input.length <= maxFiles);
  let size = 0;
  return input.map((item) => {
    check(item && typeof item.data === "string" && typeof item.name === "string");
    const name = field(item.name, 160);
    check(!/[\\/\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(name), 400, "files");
    const bytes = Buffer.from(item.data, "base64");
    size += bytes.length;
    const ext = name.split(".").pop()?.toLowerCase();
    const signature =
      ext === "pdf"
        ? "255044462d"
        : ext === "png"
          ? "89504e470d0a1a0a"
          : ext === "jpg" || ext === "jpeg"
            ? "ffd8ff"
            : "";
    check(
      signature &&
        bytes.toString("hex", 0, signature.length / 2) === signature &&
        size <= maxBytes &&
        bytes.toString("base64") === item.data,
      400,
      "files",
    );
    return { name, data: item.data };
  });
}
