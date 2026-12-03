import * as StellarSdk from "npm:@stellar/stellar-sdk";

const NETWORK_PASSPHRASES: Record<string, string> = {
  PUBLIC: StellarSdk.Networks.PUBLIC,
  TESTNET: StellarSdk.Networks.TESTNET,
  FUTURENET: StellarSdk.Networks.FUTURENET,
};

// These are the names set on the StaffPurse project: ANCHOR_CONTRACT_ID and
// STELLAR_SERVICE_SECRET_KEY. Reading SOROBAN_* here starts the function with
// those variables unset, which fails on the first anchoring call.
function requiredEnv(name: string): string {
  const value = Deno.env.get(name);
  if (!value) {
    throw new Error(`${name} is missing`);
  }
  return value;
}

function passphrase(): string {
  const name = Deno.env.get("STELLAR_NETWORK") || "TESTNET";
  const value = NETWORK_PASSPHRASES[name];
  if (!value) {
    throw new Error(
      `STELLAR_NETWORK must be one of ${Object.keys(NETWORK_PASSPHRASES).join(", ")}, got ${name}`,
    );
  }
  return value;
}

function rpcUrl(): string {
  return Deno.env.get("SOROBAN_RPC_URL") || "https://soroban-testnet.stellar.org";
}

/**
 * The contract keys batches by an 8 character Symbol, so a YYYY-MM-DD date is
 * sent without its hyphens.
 */
export function batchDateSymbol(batchDate: string): string {
  const symbol = batchDate.replace(/-/g, "");
  if (!/^\d{8}$/.test(symbol)) {
    throw new Error(`batch date must be YYYY-MM-DD, got ${batchDate}`);
  }
  return symbol;
}

function rootBytes(merkleRoot: string): Uint8Array {
  const clean = merkleRoot.startsWith("0x") ? merkleRoot.slice(2) : merkleRoot;
  if (!/^[0-9a-fA-F]{64}$/.test(clean)) {
    throw new Error("merkle root must be 64 hex characters (32 bytes)");
  }
  return Uint8Array.from(clean.match(/.{2}/g)!.map((pair) => parseInt(pair, 16)));
}

/**
 * Reads the root anchored for a batch date, or null when nothing is anchored.
 */
export async function readAnchoredRoot(batchDate: string): Promise<string | null> {
  const server = new StellarSdk.rpc.Server(rpcUrl());
  const contract = new StellarSdk.Contract(requiredEnv("ANCHOR_CONTRACT_ID"));

  const source = new StellarSdk.Account(StellarSdk.Keypair.random().publicKey(), "0");
  const tx = new StellarSdk.TransactionBuilder(source, {
    fee: StellarSdk.BASE_FEE,
    networkPassphrase: passphrase(),
  })
    .addOperation(
      contract.call(
        "get_root",
        StellarSdk.nativeToScVal(batchDateSymbol(batchDate), { type: "symbol" }),
      ),
    )
    .setTimeout(30)
    .build();

  const simulation = await server.simulateTransaction(tx);
  if (!StellarSdk.rpc.Api.isSimulationSuccess(simulation) || !simulation.result) {
    return null;
  }

  const retval = simulation.result.retval;
  // Handle different SDK versions where retval may be a ScVal or a plain object
  let switchName: string | null = null;
  let bytes: number[] | null = null;
  if (typeof retval?.switch === "function") {
    switchName = retval.switch().name;
    if (switchName === "scvBytes" && typeof retval.bytes === "function") {
      bytes = Array.from(retval.bytes());
    }
  } else if (retval?._switch) {
    switchName = retval._switch.name;
    if (switchName === "scvBytes" && retval._value) {
      bytes = Array.from(retval._value);
    }
  } else if (retval?.type) {
    switchName = retval.type;
    if (switchName === "scvBytes" && retval.value) {
      bytes = Array.from(retval.value);
    }
  }

  if (switchName !== "scvBytes" || !bytes) {
    return null;
  }

  return bytes
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Submits an anchored root for a batch date and returns the transaction hash
 * once the network has confirmed it.
 */
export async function submitAnchorRoot(merkleRoot: string, batchDate: string): Promise<string> {
  const keypair = StellarSdk.Keypair.fromSecret(requiredEnv("STELLAR_SERVICE_SECRET_KEY"));
  const contract = new StellarSdk.Contract(requiredEnv("ANCHOR_CONTRACT_ID"));
  const server = new StellarSdk.rpc.Server(rpcUrl());

  const sourceAccount = await server.getAccount(keypair.publicKey());

  const tx = new StellarSdk.TransactionBuilder(sourceAccount, {
    fee: StellarSdk.BASE_FEE,
    networkPassphrase: passphrase(),
  })
    .addOperation(
      contract.call(
        "anchor_root",
        StellarSdk.nativeToScVal(batchDateSymbol(batchDate), { type: "symbol" }),
        StellarSdk.nativeToScVal(rootBytes(merkleRoot), { type: "bytes" }),
      ),
    )
    .setTimeout(30)
    .build();

  const prepared = await server.prepareTransaction(tx);
  prepared.sign(keypair);

  const submission = await server.sendTransaction(prepared);
  if (submission.status === "ERROR") {
    throw new Error(`anchor_root was rejected: ${JSON.stringify(submission.errorResult)}`);
  }

  // sendTransaction only means the transaction was accepted, not that the
  // contract call succeeded, so poll until it is included in a ledger.
  for (let attempt = 0; attempt < 15; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const result = await server.getTransaction(submission.hash);
    if (result.status === StellarSdk.rpc.Api.GetTransactionStatus.SUCCESS) {
      return submission.hash;
    }
    if (result.status === StellarSdk.rpc.Api.GetTransactionStatus.FAILED) {
      throw new Error(`anchor_root failed on ledger ${submission.hash}`);
    }
  }

  throw new Error(`anchor_root was not confirmed in time: ${submission.hash}`);
}
