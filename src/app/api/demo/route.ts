import { after, NextResponse } from "next/server";
import { z } from "zod";
import { apiError } from "@/lib/api";
import { randomCustomer } from "@/lib/mock-documents";
import { PipelineError, createAccountRequest, runScreening, stageSampleDocuments } from "@/lib/pipeline";

/** Create N dummy customers with sample documents and run them through the pipeline. */
export async function POST(req: Request) {
  try {
    if (process.env.NODE_ENV === "production" && process.env.ENABLE_DEMO !== "true")
      throw new PipelineError("Demo data is disabled in production. Set ENABLE_DEMO=true to allow it.", 403);
    const { count } = z.object({ count: z.number().int().min(1).max(20).default(5) }).parse(await req.json().catch(() => ({})));
    const ids: string[] = [];
    for (let i = 0; i < count; i++) {
      const row = await createAccountRequest(randomCustomer());
      const res = await stageSampleDocuments(row.id);
      ids.push(row.id);
      if (res.ready) after(() => runScreening(row.id));
    }
    return NextResponse.json({ created: ids.length, ids }, { status: 201 });
  } catch (err) {
    return apiError(err);
  }
}
