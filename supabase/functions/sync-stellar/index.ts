import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const JSON_HEADERS = { "Content-Type": "application/json" };
const HORIZON_URL = Deno.env.get("STELLAR_HORIZON_URL") || "https://horizon-testnet.stellar.org";
const NETWORK = Deno.env.get("STELLAR_NETWORK") || "testnet";

type SupabaseClient = ReturnType<typeof createClient>;

interface BusinessRow {
  id: string;
  name: string;
}

interface StaffRow {
  id: string;
  business_id: string;
  name: string;
  stellar_public_key: string | null;
}

interface AssignmentRow {
  id: string;
  staff_member_id: string;
  stellar_account_id: string | null;
  bmoni_card_id: string | null;
}

interface HorizonPayment {
  id: string;
  transaction_hash: string;
  type: string;
  amount?: string;
  asset_type?: string;
  asset_code?: string;
  from?: string;
  to?: string;
  created_at: string;
}

interface HorizonPaymentsResponse {
  _embedded?: { records: HorizonPayment[] };
  next?: { href: string };
}

interface Summary {
  mode: "dry_run" | "write";
  businesses: number;
  staff_with_stellar_key: number;
  payments_seen: number;
  payments_written: number;
  skipped: { account: string; reason: string }[];
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

async function horizonGet(path: string): Promise<unknown> {
  const response = await fetch(`${HORIZON_URL}${path}`);
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`GET ${path} failed: ${response.status} ${await response.text()}`);
  }
  return await response.json();
}

async function listPaymentsForAccount(accountId: string, limit = 100): Promise<HorizonPayment[]> {
  const data = (await horizonGet(
    `/accounts/${accountId}/payments?limit=${limit}&order=desc`,
  )) as HorizonPaymentsResponse | null;
  if (!data || !data._embedded) return [];
  return data._embedded.records.filter(
    (r) => r.type === "payment" || r.type === "path_payment_strict_receive",
  );
}

function toKobo(amount: string | undefined): number | null {
  if (!amount) return null;
  const major = Number(amount);
  if (!Number.isFinite(major)) return null;
  return Math.round(major * 100);
}

function occurredAt(payment: HorizonPayment): string | null {
  const parsed = new Date(payment.created_at);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

async function getOrCreateAssignment(
  supabase: SupabaseClient,
  staffId: string,
  stellarAccountId: string,
): Promise<string | null> {
  // Check if assignment already exists
  const { data: existing, error: readError } = await supabase
    .from("card_assignment")
    .select("id")
    .eq("staff_member_id", staffId)
    .eq("stellar_account_id", stellarAccountId)
    .limit(1);

  if (readError) throw new Error(`reading card_assignment failed: ${readError.message}`);
  if (existing && existing.length > 0) return existing[0].id;

  // Create new assignment
  const { data: inserted, error: insertError } = await supabase
    .from("card_assignment")
    .insert({
      staff_member_id: staffId,
      stellar_account_id: stellarAccountId,
      status: "active",
    })
    .select("id")
    .single();

  if (insertError) throw new Error(`inserting card_assignment failed: ${insertError.message}`);
  return inserted.id as string;
}

async function writePayments(
  supabase: SupabaseClient,
  assignmentId: string,
  payments: HorizonPayment[],
  staffPublicKey: string,
): Promise<number> {
  const rows = [];
  for (const payment of payments) {
    const amount = toKobo(payment.amount);
    const at = occurredAt(payment);
    if (amount === null || at === null) continue;

    // Only record payments sent FROM the staff account (spending)
    if (payment.from !== staffPublicKey) continue;

    rows.push({
      card_assignment_id: assignmentId,
      stellar_transaction_hash: payment.transaction_hash,
      amount_ngn: amount,
      description: `Stellar payment to ${payment.to?.slice(0, 8)}...`,
      occurred_at: at,
      synced_at: new Date().toISOString(),
    });
  }

  if (rows.length === 0) return 0;

  const { error } = await supabase
    .from("transaction_cache")
    .upsert(rows, { onConflict: "stellar_transaction_hash" });

  if (error) throw new Error(`writing transaction_cache failed: ${error.message}`);
  return rows.length;
}

serve(async (req) => {
  if (req.method !== "POST") {
    return json({ status: "error", message: "POST required" }, 405);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    return json({ status: "error", message: "SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set" }, 500);
  }

  let dryRun = false;
  try {
    const body = await req.json().catch(() => ({}));
    dryRun = body.dry_run === true;
  } catch {
    dryRun = false;
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false },
  });

  const { data: businesses, error: readError } = await supabase
    .from("business")
    .select("id, name");

  if (readError) {
    return json({ status: "error", message: `reading business failed: ${readError.message}` }, 500);
  }

  const summary: Summary = {
    mode: dryRun ? "dry_run" : "write",
    businesses: 0,
    staff_with_stellar_key: 0,
    payments_seen: 0,
    payments_written: 0,
    skipped: [],
  };

  const owners = (businesses ?? []) as BusinessRow[];

  for (const owner of owners) {
    summary.businesses++;

    const { data: staffMembers, error: staffError } = await supabase
      .from("staff_member")
      .select("id, business_id, name, stellar_public_key")
      .eq("business_id", owner.id)
      .eq("status", "active")
      .not("stellar_public_key", "is", null);

    if (staffError) {
      summary.skipped.push({ account: owner.name, reason: `reading staff failed: ${staffError.message}` });
      continue;
    }

    const staff = (staffMembers ?? []) as StaffRow[];

    for (const member of staff) {
      if (!member.stellar_public_key) continue;
      summary.staff_with_stellar_key++;

      let payments: HorizonPayment[];
      try {
        payments = await listPaymentsForAccount(member.stellar_public_key);
      } catch (error) {
        summary.skipped.push({ account: member.stellar_public_key, reason: (error as Error).message });
        continue;
      }

      summary.payments_seen += payments.length;

      const assignmentId = await getOrCreateAssignment(
        supabase,
        member.id,
        member.stellar_public_key,
      );

      if (!assignmentId) {
        summary.skipped.push({ account: member.stellar_public_key, reason: "failed to get/create assignment" });
        continue;
      }

      if (dryRun) continue;

      try {
        summary.payments_written += await writePayments(
          supabase,
          assignmentId,
          payments,
          member.stellar_public_key,
        );
      } catch (error) {
        summary.skipped.push({ account: member.stellar_public_key, reason: (error as Error).message });
      }
    }
  }

  return json({ status: "ok", ...summary });
});