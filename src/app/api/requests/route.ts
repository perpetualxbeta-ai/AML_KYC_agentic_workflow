import { after, NextResponse } from "next/server";
import { z } from "zod";
import { apiError } from "@/lib/api";
import { prisma } from "@/lib/db";
import { toDTO } from "@/lib/dto";
import { createAccountRequest, runScreening, stageSampleDocuments } from "@/lib/pipeline";
import { CustomerProfileSchema } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET() {
  const rows = await prisma.accountRequest.findMany({ orderBy: { updatedAt: "desc" } });
  return NextResponse.json(rows.map(toDTO));
}

const Body = z.object({ profile: CustomerProfileSchema, useSampleDocuments: z.boolean().optional() });

export async function POST(req: Request) {
  try {
    const body = Body.parse(await req.json());
    let row = await createAccountRequest(body.profile);
    if (body.useSampleDocuments) {
      const res = await stageSampleDocuments(row.id);
      row = res.request;
      if (res.ready) after(() => runScreening(row.id));
    }
    return NextResponse.json(toDTO(row), { status: 201 });
  } catch (err) {
    return apiError(err);
  }
}
