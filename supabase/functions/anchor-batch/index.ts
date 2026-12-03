import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

import { MerkleTree, hashRecordLeaf } from "../_shared/merkle.ts";
import { logDeadLetter } from "../_shared/dead_letter.ts";
import { withRetry } from "../_shared/retry.ts";
import { readAnchoredRoot, submitAnchorRoot } from "./stellar.ts";

const JSON_HEADERS = { "Content-Type": "application/json" };
const MAX_ATTEMPTS = 3;

type SupabaseClient = ReturnType<typeof createClient>;

interface TransactionRow {
  id: string;
  transaction_id: string;
  amount_ngn: number;
  occurred_at: string;
  merkle_proof: unknown;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

function parseBatchDate(value: unknown): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(`batch_date must be YYYY-MM-DD, got ${JSON.stringify(value)}`);
  }

  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new Error(`batch_date is not a real date: ${value}`);
  }

  return value;
}

/**
 * Stores the proof for every record that does not have one yet.
 */
async function storeProofs(
  supabase: SupabaseClient,
  records: TransactionRow[],
  tree: MerkleTree,
): Promise<number> {
  let written = 0;

  for (let index = 0; index < records.length; index++) {
    const record = records[index];
    if (record.merkle_proof) continue;

    const { error } = await supabase
      .from("transaction_cache")
      .update({ merkle_proof: tree.getProof(index) })
      .eq("id", record.id);

    if (error) {
      throw new Error(`storing the proof for record ${record.id} failed: ${error.message}`);
    }

    written++;
  }

  return written;
}

async function storeBatch(
  supabase: SupabaseClient,
  batchDate: string,
  merkleRoot: string,
  recordCount: number,
  transactionHash: string | null,
): Promise<void> {
  const row: Record<string, unknown> = {
    batch_date: batchDate,
    root_hash: merkleRoot,
    total_records: recordCount,
  };

  // A re-run for an already anchored date has no new transaction hash, and
  // overwriting the stored one with null would lose the anchor receipt.
  if (transactionHash) {
    row.stellar_transaction_hash = transactionHash;
  }

  const { error } = await supabase
    .from("anchored_batches")
    .upsert(row, { onConflict: "batch_date" });

  if (error) {
    throw new Error(`recording anchored_batches for ${batchDate} failed: ${error.message}`);
  }
}

serve(async (req) => {
  if (req.method !== "POST") {
    return json({ status: "error", message: "POST required" }, 405);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    return json(
      { status: "error", message: "SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set" },
      500,
    );
  }

  let batchDate: string;
  try {
    const body = await req.json().catch(() => ({}));
    batchDate = parseBatchDate(body.batch_date ?? body.scheduled_for);
  } catch (error) {
    return json({ status: "error", message: (error as Error).message }, 400);
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false },
  });

  const dayStart = new Date(`${batchDate}T00:00:00.000Z`);
  const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);

  const { data, error: readError } = await supabase
    .from("transaction_cache")
    .select("id, bmoni_transaction_id, stellar_transaction_hash, amount_ngn, occurred_at, merkle_proof")
    .gte("occurred_at", dayStart.toISOString())
    .lt("occurred_at", dayEnd.toISOString())
    .order("occurred_at", { ascending: true });

  if (readError) {
    return json(
      { status: "error", message: `reading transaction_cache failed: ${readError.message}` },
      500,
    );
  }

  const records = (data ?? []).map((row: any) => ({
    id: row.id,
    transaction_id: row.stellar_transaction_hash ?? row.bmoni_transaction_id,
    amount_ngn: row.amount_ngn,
    occurred_at: row.occurred_at,
    merkle_proof: row.merkle_proof,
  })) as TransactionRow[];
  if (records.length === 0) {
    return json({
      status: "skipped",
      batch_date: batchDate,
      reason: "no stored spend records for this date",
    });
  }

  let tree: MerkleTree;
  try {
    const leaves: string[] = [];
    for (const record of records) {
      leaves.push(await hashRecordLeaf(record));
    }
    tree = await MerkleTree.create(leaves);
  } catch (error) {
    return json(
      { status: "error", message: `hashing ${batchDate} failed: ${(error as Error).message}` },
      500,
    );
  }

  const merkleRoot = tree.getRoot();

  let existingRoot: string | null;
  try {
    existingRoot = await readAnchoredRoot(batchDate);
  } catch (error) {
    return json(
      {
        status: "error",
        batch_date: batchDate,
        message: `reading the anchored root failed: ${(error as Error).message}`,
      },
      502,
    );
  }

  if (existingRoot && existingRoot !== merkleRoot) {
    return json(
      {
        status: "conflict",
        batch_date: batchDate,
        anchored_root: existingRoot,
        computed_root: merkleRoot,
        message:
          "a different root is already anchored for this date, so the stored records no longer match what was anchored",
      },
      409,
    );
  }

  let transactionHash: string | null = null;

  if (!existingRoot) {
    try {
      transactionHash = await withRetry(
        () => submitAnchorRoot(merkleRoot, batchDate),
        { maxRetries: MAX_ATTEMPTS },
        `anchor_root ${batchDate}`,
      );
    } catch (error) {
      await logDeadLetter(supabase, {
        batchDate,
        rootHash: merkleRoot,
        recordCount: records.length,
        errorMessage: (error as Error).message,
        errorStack: (error as Error).stack,
        payload: { batch_date: batchDate, merkle_root: merkleRoot },
        retryAttempts: MAX_ATTEMPTS,
      });

      return json(
        {
          status: "error",
          batch_date: batchDate,
          merkle_root: merkleRoot,
          message: (error as Error).message,
        },
        502,
      );
    }
  }

  try {
    const proofsWritten = await storeProofs(supabase, records, tree);
    await storeBatch(supabase, batchDate, merkleRoot, records.length, transactionHash);

    return json({
      status: existingRoot ? "already_anchored" : "anchored",
      batch_date: batchDate,
      merkle_root: merkleRoot,
      record_count: records.length,
      proofs_written: proofsWritten,
      transaction_hash: transactionHash,
    });
  } catch (error) {
    await logDeadLetter(supabase, {
      batchDate,
      rootHash: merkleRoot,
      recordCount: records.length,
      errorMessage: (error as Error).message,
      errorStack: (error as Error).stack,
      payload: { batch_date: batchDate, merkle_root: merkleRoot, transaction_hash: transactionHash },
      retryAttempts: 0,
    });

    return json(
      {
        status: "error",
        batch_date: batchDate,
        merkle_root: merkleRoot,
        transaction_hash: transactionHash,
        message: `the root is anchored but storing its proofs failed: ${(error as Error).message}`,
      },
      500,
    );
  }
});
