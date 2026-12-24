/**
 * Next.js startup hook: optional trace export to Arize Phoenix.
 *
 * Genkit owns the process's OpenTelemetry SDK, so the exporter is added through
 * Genkit's `enableTelemetry()`. Starting a second NodeSDK here would conflict
 * with it, and spans would reach only one of the two UIs.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.PHOENIX_COLLECTOR_URL) {
    try {
      const { startPhoenixTracing } = await import("./lib/tracing");
      await startPhoenixTracing(process.env.PHOENIX_COLLECTOR_URL);
    } catch (err) {
      console.warn("[tracing] Phoenix export disabled:", err instanceof Error ? err.message : err);
    }
  }
}
