import { createMockAgent } from "./mock-agent";
import type { ScreeningAgent } from "./types";

let override: ScreeningAgent | null = null;

/** Tests only: force a specific agent. Pass null to restore the configured one. */
export function setScreeningAgent(agent: ScreeningAgent | null) {
  override = agent;
}

export async function getScreeningAgent(): Promise<ScreeningAgent> {
  if (override) return override;
  if (process.env.AGENT_MODE === "live") {
    const { createGenkitAgent } = await import("./genkit-agent");
    return createGenkitAgent();
  }
  return createMockAgent();
}

export type { ScreeningAgent, AgentInput } from "./types";
