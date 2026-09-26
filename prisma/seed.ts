/**
 * Seeds demo requests and pushes each one through the pipeline with the mock agent
 * (no delay). Run with: npm run db:seed
 */
import "dotenv/config";
import { randomCustomer } from "../src/lib/mock-documents";
import { createAccountRequest, runScreening, stageSampleDocuments } from "../src/lib/pipeline";
import { prisma } from "../src/lib/db";

async function main() {
  const n = Number(process.argv[2] ?? 9);
  for (let i = 0; i < n; i++) {
    const r = await createAccountRequest(randomCustomer());
    // Leave one request in DATA_INGESTION so the column isn't empty.
    if (i === 0) continue;
    await stageSampleDocuments(r.id);
    await runScreening(r.id);
  }
  const counts = await prisma.accountRequest.groupBy({ by: ["state"], _count: true });
  console.table(counts.map((c) => ({ state: c.state, count: c._count })));
}

main().finally(() => prisma.$disconnect());
