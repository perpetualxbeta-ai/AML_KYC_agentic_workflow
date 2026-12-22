/**
 * Analyst sign-in. Analysts are listed in ANALYSTS as `id|name|sha256(access code)`,
 * separated by `;` (`npm run analyst:add` writes the entry). A signed-in analyst holds
 * an HMAC-signed, HttpOnly cookie, and the audit trail takes its identity from that
 * cookie, never from the request body.
 *
 * This is a stopgap for a single team. Replace it with your SSO before production.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { PipelineError } from "./pipeline";

export const SESSION_COOKIE = "kyc_session";
export const SESSION_SECONDS = 8 * 60 * 60;

export interface Analyst {
  id: string;
  name: string;
}

export const analystLabel = (a: Analyst) => `${a.name} (${a.id})`;

function analysts(): Array<Analyst & { codeHash: string }> {
  return (process.env.ANALYSTS ?? "")
    .split(";")
    .map((entry) => entry.split("|").map((s) => s.trim()))
    .filter((p) => p.length === 3 && p[0] && p[1] && /^[0-9a-f]{64}$/.test(p[2]))
    .map(([id, name, codeHash]) => ({ id, name, codeHash }));
}

/** Null when sign-in is not configured, which leaves every analyst action refused. */
function secret(): string | null {
  const s = process.env.SESSION_SECRET ?? "";
  return s.length >= 32 ? s : null;
}

const sign = (payload: string, key: string) => createHmac("sha256", key).update(payload).digest("base64url");

function safeEqual(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Check an access code and return the session token. */
export function signIn(analystId: string, accessCode: string): { analyst: Analyst; token: string } {
  const key = secret();
  const list = analysts();
  if (!key || !list.length) throw new PipelineError("Analyst sign-in is not set up. Run `npm run analyst:add` and restart the server.", 503);

  const found = list.find((a) => a.id === analystId.trim());
  const hash = createHash("sha256").update(accessCode).digest("hex");
  if (!found || !safeEqual(hash, found.codeHash)) throw new PipelineError("Analyst ID or access code is incorrect", 401);

  const payload = Buffer.from(JSON.stringify({ id: found.id, exp: Date.now() + SESSION_SECONDS * 1000 })).toString("base64url");
  return { analyst: { id: found.id, name: found.name }, token: `${payload}.${sign(payload, key)}` };
}

export function verifySession(token: string | undefined): Analyst | null {
  const key = secret();
  const [payload, signature] = token?.split(".") ?? [];
  if (!key || !payload || !signature || !safeEqual(signature, sign(payload, key))) return null;
  try {
    const { id, exp } = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { id: string; exp: number };
    if (!(exp > Date.now())) return null;
    // Looked up again so that removing an analyst from ANALYSTS ends their session.
    const found = analysts().find((a) => a.id === id);
    return found ? { id: found.id, name: found.name } : null;
  } catch {
    return null;
  }
}

/** The signed-in analyst, or a 401. */
export function requireAnalyst(req: Request): Analyst {
  const token = req.headers.get("cookie")?.split(/;\s*/).find((c) => c.startsWith(`${SESSION_COOKIE}=`))?.slice(SESSION_COOKIE.length + 1);
  const analyst = verifySession(token);
  if (!analyst) throw new PipelineError("Sign in as an analyst to do this", 401);
  return analyst;
}
