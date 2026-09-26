import type { CustomerProfile, ScreeningResult } from "../types";

export interface AgentInput {
  profile: CustomerProfile;
  passportPdf: Buffer;
  utilityBillJpeg: Buffer;
  selfiePng: Buffer;
  transactionsCsv: string;
}

export type AgentStepReporter = (message: string, data?: Record<string, unknown>) => void | Promise<void>;

export interface ScreeningAgent {
  mode: "mock" | "live";
  run(input: AgentInput, onStep: AgentStepReporter): Promise<ScreeningResult>;
}
