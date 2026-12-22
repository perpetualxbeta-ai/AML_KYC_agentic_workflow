/**
 * Adds an analyst to .env and prints their access code once.
 *   npm run analyst:add -- AML-042 "J. Lim"
 */
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const [id, name] = process.argv.slice(2).map((s) => s.trim());
if (!id || !name || /[|;"\n]/.test(id + name)) {
  console.error('Usage: npm run analyst:add -- AML-042 "J. Lim"');
  process.exit(1);
}

let env = existsSync(".env") ? readFileSync(".env", "utf8") : "";
const get = (key: string) => new RegExp(`^${key}="?([^"\\n]*)"?$`, "m").exec(env)?.[1] ?? "";
const set = (key: string, value: string) => {
  const line = `${key}="${value}"`;
  const at = new RegExp(`^${key}=.*$`, "m");
  env = at.test(env) ? env.replace(at, () => line) : `${env}${env && !env.endsWith("\n") ? "\n" : ""}${line}\n`;
};

const code = randomBytes(12).toString("base64url");
const others = get("ANALYSTS").split(";").filter((e) => e && e.split("|")[0] !== id);
set("ANALYSTS", [...others, `${id}|${name}|${createHash("sha256").update(code).digest("hex")}`].join(";"));
if (get("SESSION_SECRET").length < 32) set("SESSION_SECRET", randomBytes(32).toString("hex"));
writeFileSync(".env", env, { mode: 0o600 });

console.log(`Added ${name} (${id}). Access code, shown once: ${code}\nRestart the server to pick it up.`);
