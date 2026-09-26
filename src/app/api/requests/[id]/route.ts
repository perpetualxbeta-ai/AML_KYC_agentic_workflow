import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { toDTO } from "@/lib/dto";
import type { RouteCtx } from "@/lib/api";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: RouteCtx) {
  const { id } = await params;
  const row = await prisma.accountRequest.findUnique({ where: { id } });
  if (!row) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(toDTO(row));
}
