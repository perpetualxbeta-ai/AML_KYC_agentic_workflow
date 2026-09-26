import { createMockAgent } from "./mock-agent";
import type { ScreeningAgent } from "./types";

export async function getScreeningAgent(): Promise<ScreeningAgent> {
  if (process.env.AGENT_MODE === "live") {
    const { createGenkitAgent } = await import("./genkit-agent");
    return createGenkitAgent();
  }
  return createMockAgent();
}

export type { ScreeningAgent, AgentInput } from "./types";
