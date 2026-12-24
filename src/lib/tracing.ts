/** Node-only OpenTelemetry setup, loaded by `src/instrumentation.ts`. */
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-proto";
import { AlwaysOnSampler, BatchSpanProcessor, SamplingDecision, type Sampler } from "@opentelemetry/sdk-trace-base";
import "genkit"; // registers the telemetry provider that enableTelemetry() needs
import { enableTelemetry } from "genkit/tracing";

const alwaysOn = new AlwaysOnSampler();

/** Drops Next.js's own request spans. The board polls every 1–5 s, which would bury the screening traces. */
const skipNextSpans: Sampler = {
  shouldSample: (_ctx, _traceId, _name, _kind, attributes) =>
    "next.span_type" in attributes ? { decision: SamplingDecision.NOT_RECORD } : alwaysOn.shouldSample(),
  toString: () => "SkipNextSpans",
};

/** Spans are exported in the background, so an unreachable Phoenix only loses traces. */
export async function startPhoenixTracing(url: string) {
  // Phoenix accepts OTLP over HTTP as protobuf only, hence the `-proto` exporter.
  await enableTelemetry({
    serviceName: "sentinel-kyc",
    sampler: skipNextSpans,
    spanProcessors: [new BatchSpanProcessor(new OTLPTraceExporter({ url }))],
  });
}
