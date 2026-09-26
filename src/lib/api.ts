import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { PipelineError } from "./pipeline";
import { TransitionError } from "./state-machine";

export function apiError(err: unknown) {
  if (err instanceof ZodError)
    return NextResponse.json({ error: "Validation failed", issues: err.issues.map((i) => `${i.path.join(".")}: ${i.message}`) }, { status: 422 });
  if (err instanceof TransitionError)
    return NextResponse.json({ error: err.message, unmet: err.unmet }, { status: 409 });
  if (err instanceof PipelineError) return NextResponse.json({ error: err.message }, { status: err.status });
  console.error(err);
  return NextResponse.json({ error: "Internal server error" }, { status: 500 });
}

export type RouteCtx = { params: Promise<{ id: string }> };
