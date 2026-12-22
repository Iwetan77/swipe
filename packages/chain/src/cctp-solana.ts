import {
  type BurnSeen,
  CCTP_SOURCES,
  CCTP_TESTNET,
  contractBytes32,
  hookRecipient,
  STELLAR_DOMAIN,
} from './cctp.js'

/*
 * Reading Solana for USDC burned to Stellar. Every burn to a chain passes Circle's program the
 * one account that holds that chain's token messenger, so following Stellar's account shows the
 * traffic between Solana and Stellar and nothing else. Swipe reads the burn from the instruction
 * itself; Circle's attestation then works as it does for any other source.
 */

const S = CCTP_SOURCES.solanaDevnet

/** sha256("global:deposit_for_burn_with_hook"), first eight bytes: Anchor's name for the call. */
const DEPOSIT_FOR_BURN_WITH_HOOK = '6ff53e83cc6cdf9b'

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'

/** Base58, as Solana's RPC gives instruction data. */
export function fromBase58(text: string): Buffer {
  let n = 0n
  for (const c of text) {
    const v = ALPHABET.indexOf(c)
    if (v < 0) throw new Error('not base58')
    n = n * 58n + BigInt(v)
  }
  const zeros = /^1*/.exec(text)?.[0].length ?? 0
  const hex = n === 0n ? '' : n.toString(16)
  return Buffer.concat([Buffer.alloc(zeros), Buffer.from(hex.length % 2 ? `0${hex}` : hex, 'hex')])
}

/**
 * Read a deposit_for_burn_with_hook instruction: the eight-byte name, then amount (u64),
 * destination domain (u32), mint recipient, destination caller, max fee (u64), finality (u32) and
 * the hook with its length, all little-endian. Null for anything that isn't for Stellar through
 * the forwarder.
 */
export function parseSolanaBurn(
  data: Buffer,
): Pick<BurnSeen, 'amount6' | 'maxFee6' | 'forwardTo'> | null {
  if (data.length < 100 || data.toString('hex', 0, 8) !== DEPOSIT_FOR_BURN_WITH_HOOK) return null
  const forwarder = contractBytes32(CCTP_TESTNET.forwarder).slice(2)
  if (data.readUInt32LE(16) !== STELLAR_DOMAIN) return null
  if (data.toString('hex', 20, 52) !== forwarder) return null
  if (data.toString('hex', 52, 84) !== forwarder) return null
  const forwardTo = hookRecipient(data.subarray(100, 100 + data.readUInt32LE(96)))
  if (!forwardTo) return null
  return { amount6: data.readBigUInt64LE(8), maxFee6: data.readBigUInt64LE(84), forwardTo }
}

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))

/** One RPC call. The public endpoint limits how often each method is called, so wait and retry. */
async function solana<T>(method: string, params: unknown[]): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(S.rpc, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: AbortSignal.timeout(20_000),
    })
    const body = (await res.json().catch(() => ({}))) as {
      result?: T
      error?: { code: number; message: string }
    }
    const limited = res.status === 429 || body.error?.code === 429
    if (limited && attempt < 5) {
      await wait(2000 * (attempt + 1))
      continue
    }
    if (!res.ok || body.error || body.result === undefined)
      throw new Error(`${method}: ${body.error?.message ?? res.status}`)
    return body.result
  }
}

/**
 * The newest slot to read up to. Slots, not blocks: some are empty. The margin lets every node
 * behind the public endpoint catch up, so a burn is not skipped because one was behind.
 */
export async function solanaHead(): Promise<number> {
  return (await solana<number>('getSlot', [{ commitment: 'finalized' }])) - 32
}

interface Signature {
  signature: string
  slot: number
  err: unknown
}
interface Instruction {
  programIdIndex: number
  data: string
}
interface Transaction {
  transaction: { message: { accountKeys: string[]; instructions: Instruction[] } }
  meta: {
    innerInstructions: { instructions: Instruction[] }[] | null
    loadedAddresses?: { writable: string[]; readonly: string[] }
  }
}

/** Burns to Stellar through the forwarder in a range of slots (inclusive), oldest first. */
export async function solanaBurns(fromSlot: number, toSlot: number): Promise<BurnSeen[]> {
  const seen: Signature[] = []
  let before: string | undefined
  for (;;) {
    const page = await solana<Signature[]>('getSignaturesForAddress', [
      S.stellarMessenger,
      { limit: 1000, commitment: 'finalized', ...(before ? { before } : {}) },
    ])
    seen.push(...page.filter((s) => s.slot >= fromSlot && s.slot <= toSlot && !s.err))
    const last = page.at(-1)
    if (page.length < 1000 || !last || last.slot < fromSlot) break
    before = last.signature
  }

  const burns: BurnSeen[] = []
  for (const s of seen.reverse()) {
    const tx = await solana<Transaction | null>('getTransaction', [
      s.signature,
      { encoding: 'json', commitment: 'finalized', maxSupportedTransactionVersion: 0 },
    ])
    if (!tx) throw new Error(`${s.signature} is not readable yet`)
    const { message } = tx.transaction
    const keys = [
      ...message.accountKeys,
      ...(tx.meta.loadedAddresses?.writable ?? []),
      ...(tx.meta.loadedAddresses?.readonly ?? []),
    ]
    // A wallet may call Circle directly or through another program.
    const calls = [
      ...message.instructions,
      ...(tx.meta.innerInstructions ?? []).flatMap((i) => i.instructions),
    ]
    for (const c of calls) {
      if (keys[c.programIdIndex] !== S.tokenMessenger) continue
      const burn = parseSolanaBurn(fromBase58(c.data))
      if (burn) burns.push({ txHash: s.signature, block: s.slot, ...burn })
    }
  }
  return burns
}
