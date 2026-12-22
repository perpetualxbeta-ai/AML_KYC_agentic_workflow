/**
 * Temporary staging area for onboarding files. Files are validated for type
 * (extension, MIME and magic bytes), hashed, and written to STAGING_DIR. In
 * production, swap this for an encrypted object store with a retention policy.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { DOCUMENT_REQUIREMENTS, type DocumentKind, type StagedDocument } from "./types";

const STAGING_DIR = process.env.STAGING_DIR || path.join(process.cwd(), ".staging");
export const MAX_FILE_BYTES = 10 * 1024 * 1024;

export function validateDocument(kind: DocumentKind, fileName: string, mimeType: string, data: Buffer): string | null {
  const req = DOCUMENT_REQUIREMENTS[kind];
  const ext = path.extname(fileName).toLowerCase();
  if (!req.extensions.includes(ext)) return `${req.label} must be a ${req.format} file (${req.extensions.join(", ")})`;
  if (mimeType && !req.mime.includes(mimeType) && mimeType !== "application/octet-stream")
    return `${req.label} has unexpected MIME type ${mimeType}`;
  if (data.length === 0) return `${req.label} is empty`;
  if (data.length > MAX_FILE_BYTES) return `${req.label} exceeds ${MAX_FILE_BYTES / 1024 / 1024} MB`;
  if (req.magic && !req.magic.every((b, i) => data[i] === b)) return `${req.label} content is not a valid ${req.format}`;
  if (kind === "transactions") {
    const header = data.subarray(0, 500).toString("utf8").split(/\r?\n/)[0].toLowerCase();
    for (const col of ["date", "amount"]) if (!header.includes(col)) return `Transaction CSV is missing a "${col}" column`;
  }
  return null;
}

export async function stageDocument(
  requestId: string,
  kind: DocumentKind,
  fileName: string,
  mimeType: string,
  data: Buffer,
  source: StagedDocument["source"],
): Promise<StagedDocument> {
  const dir = path.join(STAGING_DIR, requestId);
  await mkdir(dir, { recursive: true });
  const safe = path.basename(fileName).replace(/[^\w.-]/g, "_");
  const sha256 = createHash("sha256").update(data).digest("hex");
  // The hash is part of the path, so a later upload can never replace the bytes of an earlier one.
  const stagedPath = path.join(dir, `${kind}-${sha256.slice(0, 16)}-${safe}`);
  await writeFile(stagedPath, data);
  return {
    kind,
    fileName: safe,
    mimeType: mimeType || DOCUMENT_REQUIREMENTS[kind].mime[0],
    sizeBytes: data.length,
    sha256,
    stagedPath: path.relative(process.cwd(), stagedPath),
    stagedAt: new Date().toISOString(),
    source,
  };
}

export async function readStaged(doc: StagedDocument): Promise<Buffer> {
  const data = await readFile(path.resolve(process.cwd(), doc.stagedPath));
  if (createHash("sha256").update(data).digest("hex") !== doc.sha256)
    throw new Error(`Staged ${doc.kind} file does not match its recorded SHA-256 hash`);
  return data;
}
