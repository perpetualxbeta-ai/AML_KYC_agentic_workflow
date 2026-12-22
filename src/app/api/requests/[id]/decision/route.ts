import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, type RouteCtx } from "@/lib/api";
import { analystLabel, requireAnalyst } from "@/lib/auth";
import { toDTO } from "@/lib/dto";
import { recordDecision } from "@/lib/pipeline";

const Body = z.object({
  decision: z.enum(["APPROVE", "REJECT"]),
  justification: z.string(),
});

export async function POST(req: Request, { params }: RouteCtx) {
  try {
    const analyst = requireAnalyst(req);
    const { id } = await params;
    const body = Body.parse(await req.json());
    return NextResponse.json(toDTO(await recordDecision(id, { ...body, analystName: analystLabel(analyst) })));
  } catch (err) {
    return apiError(err);
  }
}
