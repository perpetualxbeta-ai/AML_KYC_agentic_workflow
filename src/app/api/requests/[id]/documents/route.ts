import { after, NextResponse } from "next/server";
import { apiError, type RouteCtx } from "@/lib/api";
import { toDTO } from "@/lib/dto";
import { PipelineError, runScreening, stageDocuments, stageSampleDocuments, type IncomingFile } from "@/lib/pipeline";
import { DOCUMENT_KINDS } from "@/lib/types";

/** multipart/form-data with fields passport, utilityBill, selfie, transactions, or `sample=true`. */
export async function POST(req: Request, { params }: RouteCtx) {
  try {
    const { id } = await params;
    const form = await req.formData();
    let result;
    if (form.get("sample") === "true") {
      result = await stageSampleDocuments(id);
    } else {
      const files: IncomingFile[] = [];
      for (const kind of DOCUMENT_KINDS) {
        const f = form.get(kind);
        if (f instanceof File && f.size > 0) {
          files.push({ kind, fileName: f.name, mimeType: f.type, data: Buffer.from(await f.arrayBuffer()), source: "upload" });
        }
      }
      if (!files.length) throw new PipelineError("No files provided", 400);
      result = await stageDocuments(id, files);
    }
    if (result.ready) after(() => runScreening(id));
    return NextResponse.json({ request: toDTO(result.request), ready: result.ready, missing: result.missing });
  } catch (err) {
    return apiError(err);
  }
}
