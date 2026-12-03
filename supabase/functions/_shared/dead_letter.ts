/**
 * Dead Letter Queue (DLQ) Logging Helper
 *
 * Records permanently failed Soroban RPC submissions to the dead_letter table in
 * Supabase. That table has RLS enabled with no policies, so only the service
 * role can write to it.
 */

export interface DeadLetterEntry {
  batchDate: string;
  rootHash: string;
  recordCount: number;
  errorMessage: string;
  errorStack?: string;
  payload?: Record<string, unknown>;
  retryAttempts: number;
}

/** The little of the Supabase client this helper needs. */
interface DeadLetterTable {
  insert(row: Record<string, unknown>): PromiseLike<{
    error: { message: string } | null;
  }>;
}

interface DeadLetterClient {
  from(table: string): DeadLetterTable;
}

export async function logDeadLetter(
  supabaseClient: unknown,
  entry: DeadLetterEntry
): Promise<void> {
  try {
    const { error } = await (supabaseClient as DeadLetterClient)
      .from('dead_letter')
      .insert({
        batch_date: entry.batchDate,
        root_hash: entry.rootHash,
        record_count: entry.recordCount,
        error_message: entry.errorMessage,
        error_stack: entry.errorStack,
        payload: entry.payload ?? {},
        retry_attempts: entry.retryAttempts,
        created_at: new Date().toISOString(),
      });

    if (error) {
      console.error('[DLQ] Failed to persist entry to dead_letter table:', error.message);
    } else {
      console.log(`[DLQ] Successfully recorded failed batch ${entry.batchDate} to dead_letter queue.`);
    }
  } catch (dbErr) {
    console.error('[DLQ] Exception writing to dead_letter table:', dbErr);
  }
}
