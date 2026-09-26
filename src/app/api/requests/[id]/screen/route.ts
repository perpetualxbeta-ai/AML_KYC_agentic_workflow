import { after, NextResponse } from "next/server";
import { apiError, type RouteCtx } from "@/lib/api";
import { prisma } from "@/lib/db";
import { PipelineError, runScreening } from "@/lib/pipeline";

/** Re-run the agent for a request stuck in AI_AGENTIC_SCREENING (e.g. after a server restart). */
export async function POST(_req: Request, { params }: RouteCtx) {
  try {
    const { id } = await params;
    const row = await prisma.accountRequest.findUnique({ where: { id } });
    if (!row) throw new PipelineError("Not found", 404);
    if (row.state !== "AI_AGENTIC_SCREENING") throw new PipelineError(`Screening can only run in AI_AGENTIC_SCREENING (currently ${row.state})`, 409);
    after(() => runScreening(id));
    return NextResponse.json({ started: true }, { status: 202 });
  } catch (err) {
    return apiError(err);
  }
}
