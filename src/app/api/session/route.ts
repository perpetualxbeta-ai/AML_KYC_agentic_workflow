import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError } from "@/lib/api";
import { SESSION_COOKIE, SESSION_SECONDS, signIn } from "@/lib/auth";

const Body = z.object({ analystId: z.string().min(1), accessCode: z.string().min(1) });

const cookie = { httpOnly: true, sameSite: "strict", secure: process.env.NODE_ENV === "production", path: "/" } as const;

export async function POST(req: Request) {
  try {
    const body = Body.parse(await req.json());
    const { analyst, token } = signIn(body.analystId, body.accessCode);
    const res = NextResponse.json({ analyst });
    res.cookies.set(SESSION_COOKIE, token, { ...cookie, maxAge: SESSION_SECONDS });
    return res;
  } catch (err) {
    return apiError(err);
  }
}

export function DELETE() {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, "", { ...cookie, maxAge: 0 });
  return res;
}
