import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { CaseFile } from "@/components/case-file/case-file";
import { parseTransactionsCsv } from "@/lib/agent/tools";
import { analystLabel, SESSION_COOKIE, verifySession } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { toDTO } from "@/lib/dto";
import { readStaged } from "@/lib/storage";
import type { Transaction } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function CasePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const row = await prisma.accountRequest.findUnique({ where: { id } });
  if (!row) notFound();
  const request = toDTO(row);

  let transactions: Transaction[] = [];
  if (request.documents.transactions) {
    try {
      transactions = parseTransactionsCsv((await readStaged(request.documents.transactions)).toString("utf8"));
    } catch {
      // Staged file may have been purged by retention policy; the case file still renders from the stored result.
    }
  }

  const analyst = verifySession((await cookies()).get(SESSION_COOKIE)?.value);

  return <CaseFile request={request} transactions={transactions} analystName={analyst && analystLabel(analyst)} />;
}
