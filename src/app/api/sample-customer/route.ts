import { NextResponse } from "next/server";
import { randomCustomer } from "@/lib/mock-documents";

export const dynamic = "force-dynamic";

export function GET() {
  return NextResponse.json(randomCustomer());
}
