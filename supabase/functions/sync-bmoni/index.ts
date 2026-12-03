import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const JSON_HEADERS = { "Content-Type": "application/json" };
const BMONI_BASE_URL = Deno.env.get("BMONI_BASE_URL") || "https://embedded-dev.bmoni.com/v1";
const MAX_CARDS_PER_BUSINESS = 25;
// Card assignments from a name match are off by default: attributing a card to
// the wrong staff member would put someone else's spend on their record, so the
// operator must opt in explicitly.
const ALLOW_NAME_MATCH_ASSIGNMENT =
  Deno.env.get("BMONI_ALLOW_NAME_MATCH_ASSIGNMENT") === "true";

type SupabaseClient = ReturnType<typeof createClient>;

interface BusinessRow {
  id: string;
  name: string;
  owner_bmoni_user_id: string | null;
  owner_wallet_id: string | null;
}

interface AssignmentRow {
  id: string;
  bmoni_card_id: string;
  staff_member: { business_id: string; name: string } | null;
}

interface BmoniCard {
  id?: string;
  cardId?: string;
  card_id?: string;
  name?: string;
  label?: string;
  cardholderName?: string;
  holderName?: string;
}

interface BmoniTransaction {
  id?: string;
  transactionId?: string;
  amount?: number | string;
  merchant?: string;
  description?: string;
  createdAt?: string;
  date?: string;
}

interface Summary {
  mode: "dry_run" | "write";
  businesses: number;
  cards: number;
  cards_with_assignment: number;
  cards_matched_by_name: number;
  cards_without_staff: number;
  transactions_seen: number;
  transactions_written: number;
  skipped: { card: string; reason: string }[];
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

/**
 * The partner key must live on the function as a secret. The request header is
 * no longer accepted: accepting it would let anyone who can hit the function
 * substitute their own key, and the secret is the only trusted source.
 */
function partnerKey(): string | null {
  return Deno.env.get("BMONI_API_KEY") ?? null;
}

function unwrap(body: unknown): unknown {
  if (body && typeof body === "object" && !Array.isArray(body)) {
    const record = body as Record<string, unknown>;
    for (const key of ["data", "cards", "transactions", "user"]) {
      if (record[key] !== undefined) return record[key];
    }
  }
  return body;
}

async function bmoniGet(path: string, apiKey: string): Promise<unknown> {
  const response = await fetch(`${BMONI_BASE_URL}${path}`, {
    headers: { "Content-Type": "application/json", "x-api-key": apiKey },
  });

  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`GET ${path} failed: ${response.status} ${await response.text()}`);
  }

  return unwrap(await response.json());
}

function cardId(card: BmoniCard): string | null {
  const id = card.id ?? card.cardId ?? card.card_id;
  return typeof id === "string" && id.length > 0 ? id : null;
}

function cardHolder(card: BmoniCard): string | null {
  const holder = card.cardholderName ?? card.holderName ?? card.name ?? card.label;
  return typeof holder === "string" && holder.trim().length > 0 ? holder.trim() : null;
}

function toKobo(amount: number | string | undefined): number | null {
  const major = typeof amount === "string" ? Number(amount) : amount;
  if (typeof major !== "number" || !Number.isFinite(major)) return null;
  return Math.round(major * 100);
}

function occurredAt(tx: BmoniTransaction): string | null {
  const value = tx.createdAt ?? tx.date;
  if (typeof value !== "string") return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

async function listCards(
  userId: string,
  walletId: string | null,
  apiKey: string,
): Promise<BmoniCard[]> {
  const paths = [
    walletId ? `/users/${userId}/smart-wallets/${walletId}/cards` : null,
    `/users/${userId}/cards`,
  ].filter((path): path is string => path !== null);

  for (const path of paths) {
    const cards = await bmoniGet(path, apiKey);
    if (Array.isArray(cards)) return cards as BmoniCard[];
  }

  return [];
}

async function listTransactions(
  userId: string,
  walletId: string | null,
  card: string,
  apiKey: string,
): Promise<BmoniTransaction[]> {
  const paths = [
    walletId ? `/users/${userId}/smart-wallets/${walletId}/cards/${card}/transactions` : null,
    `/users/${userId}/cards/${card}/transactions`,
  ].filter((path): path is string => path !== null);

  for (const path of paths) {
    const transactions = await bmoniGet(path, apiKey);
    if (Array.isArray(transactions)) return transactions as BmoniTransaction[];
  }

  return [];
}

async function assignments(
  supabase: SupabaseClient,
  businessId: string,
): Promise<Map<string, AssignmentRow>> {
  const { data, error } = await supabase
    .from("card_assignment")
    .select("id, bmoni_card_id, staff_member!inner(business_id, name)")
    .eq("staff_member.business_id", businessId);

  if (error) throw new Error(`reading card_assignment failed: ${error.message}`);

  const byCard = new Map<string, AssignmentRow>();
  for (const row of (data ?? []) as unknown as AssignmentRow[]) {
    byCard.set(row.bmoni_card_id, row);
  }

  return byCard;
}

async function attachAssignment(
  supabase: SupabaseClient,
  businessId: string,
  card: string,
  holder: string,
): Promise<string | null> {
  // Only an exact, unique name match counts: attributing a card to the wrong
  // staff member would put someone else's spend on their record.
  const { data, error } = await supabase
    .from("staff_member")
    .select("id")
    .eq("business_id", businessId)
    .eq("name", holder);

  if (error) throw new Error(`matching staff_member failed: ${error.message}`);
  if (!data || data.length !== 1) return null;

  const { data: inserted, error: insertError } = await supabase
    .from("card_assignment")
    .insert({ staff_member_id: data[0].id, bmoni_card_id: card })
    .select("id")
    .single();

  if (insertError) throw new Error(`inserting card_assignment failed: ${insertError.message}`);
  return inserted.id as string;
}

async function writeTransactions(
  supabase: SupabaseClient,
  assignmentId: string,
  transactions: BmoniTransaction[],
): Promise<number> {
  const rows = [];
  for (const tx of transactions) {
    const id = tx.id ?? tx.transactionId;
    const amount = toKobo(tx.amount);
    const at = occurredAt(tx);

    if (typeof id !== "string" || id.length === 0 || amount === null || at === null) continue;

    rows.push({
      card_assignment_id: assignmentId,
      bmoni_transaction_id: id,
      amount_ngn: amount,
      description: tx.merchant ?? tx.description ?? "Card spend",
      occurred_at: at,
      batch_date: at.slice(0, 10),
      synced_at: new Date().toISOString(),
    });
  }

  if (rows.length === 0) return 0;

  const { error } = await supabase
    .from("transaction_cache")
    .upsert(rows, { onConflict: "bmoni_transaction_id" });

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

  const apiKey = partnerKey();
  if (!apiKey) {
    return json(
      {
        status: "error",
        message: "BMONI_API_KEY is not set on this function",
      },
      500,
    );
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
    .select("id, name, owner_bmoni_user_id, owner_wallet_id")
    .not("owner_bmoni_user_id", "is", null);

  if (readError) {
    return json({ status: "error", message: `reading business failed: ${readError.message}` }, 500);
  }

  const summary: Summary = {
    mode: dryRun ? "dry_run" : "write",
    businesses: 0,
    cards: 0,
    cards_with_assignment: 0,
    cards_matched_by_name: 0,
    cards_without_staff: 0,
    transactions_seen: 0,
    transactions_written: 0,
    skipped: [],
  };

  const owners = (businesses ?? []) as BusinessRow[];

  for (const owner of owners) {
    if (!owner.owner_bmoni_user_id) continue;
    summary.businesses++;

    let cards: BmoniCard[];
    try {
      cards = await listCards(owner.owner_bmoni_user_id, owner.owner_wallet_id, apiKey);
    } catch (error) {
      summary.skipped.push({ card: owner.name, reason: (error as Error).message });
      continue;
    }

    const assigned = await assignments(supabase, owner.id);

    for (const card of cards.slice(0, MAX_CARDS_PER_BUSINESS)) {
      const id = cardId(card);
      if (!id) continue;
      summary.cards++;

      let assignment = assigned.get(id) ?? null;
      if (assignment) {
        summary.cards_with_assignment++;
      } else {
        const holder = cardHolder(card);
        if (!holder) {
          summary.cards_without_staff++;
          summary.skipped.push({ card: id, reason: "no cardholder name on the BMONI card" });
          continue;
        }

        if (!ALLOW_NAME_MATCH_ASSIGNMENT) {
          summary.cards_without_staff++;
          summary.skipped.push({
            card: id,
            reason: `name-match assignment disabled (set BMONI_ALLOW_NAME_MATCH_ASSIGNMENT=true to enable); cardholder "${holder}"`,
          });
          continue;
        }

        const staffId = await attachAssignment(supabase, owner.id, id, holder);
        if (!staffId) {
          summary.cards_without_staff++;
          summary.skipped.push({
            card: id,
            reason: `no single staff member named "${holder}" in ${owner.name}`,
          });
          continue;
        }

        summary.cards_matched_by_name++;
        assignment = {
          id: staffId,
          bmoni_card_id: id,
          staff_member: { business_id: owner.id, name: holder },
        };
      }

      let transactions: BmoniTransaction[];
      try {
        transactions = await listTransactions(owner.owner_bmoni_user_id, owner.owner_wallet_id, id, apiKey);
      } catch (error) {
        summary.skipped.push({ card: id, reason: (error as Error).message });
        continue;
      }

      summary.transactions_seen += transactions.length;

      if (dryRun) continue;

      try {
        summary.transactions_written += await writeTransactions(supabase, assignment.id, transactions);
      } catch (error) {
        summary.skipped.push({ card: id, reason: (error as Error).message });
      }
    }
  }

  return json({ status: "ok", ...summary });
});
