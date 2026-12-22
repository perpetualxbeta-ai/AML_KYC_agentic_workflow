import { after, NextResponse } from "next/server";
import { apiError, type RouteCtx } from "@/lib/api";
import { prisma } from "@/lib/db";
import { PipelineError, RESUMABLE_STATES, runScreening } from "@/lib/pipeline";

/** Resume a request stuck in screening or routing (e.g. after a server restart). */
export async function POST(_req: Request, { params }: RouteCtx) {
  try {
    const { id } = await params;
    const row = await prisma.accountRequest.findUnique({ where: { id } });
    if (!row) throw new PipelineError("Not found", 404);
    if (!RESUMABLE_STATES.includes(row.state)) throw new PipelineError(`Only ${RESUMABLE_STATES.join(" or ")} can be resumed (currently ${row.state})`, 409);
    after(() => runScreening(id));
    return NextResponse.json({ started: true }, { status: 202 });
  } catch (err) {
    return apiError(err);
  }
}
