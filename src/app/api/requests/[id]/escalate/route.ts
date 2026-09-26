import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, type RouteCtx } from "@/lib/api";
import { toDTO } from "@/lib/dto";
import { escalateToHitl } from "@/lib/pipeline";

const Body = z.object({ analystName: z.string(), reason: z.string() });

export async function POST(req: Request, { params }: RouteCtx) {
  try {
    const { id } = await params;
    const body = Body.parse(await req.json());
    return NextResponse.json(toDTO(await escalateToHitl(id, body)));
  } catch (err) {
    return apiError(err);
  }
}
