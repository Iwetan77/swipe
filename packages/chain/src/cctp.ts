import {
  type Keypair,
  Operation,
  rpc,
  StrKey,
  scValToNative,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk'
import { network } from './network.js'
import { type Submitted, server, simulate, submitSponsored } from './submit.js'

/*
 * Money in from other chains with Circle's CCTP. Someone on Base, Ethereum, Arc or
 * Solana burns USDC there with a "hook" naming a Stellar account; Circle attests to the burn; anyone then calls Circle's
 * CctpForwarder on Stellar with the message and attestation, which mints the same amount of
 * USDC on Stellar and passes it straight to the named account, in one transaction.
 *
 * Addresses and the hook format are from Circle's docs:
 * https://developers.circle.com/cctp/references/stellar-contracts and
 * https://developers.circle.com/cctp/references/stellar (testnet only here).
 */

/** Stellar's CCTP domain, and Circle's contracts on Stellar testnet. */
export const STELLAR_DOMAIN = 27
export const CCTP_TESTNET = {
  forwarder: 'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ',
  messageTransmitter: 'CBJ6MTCKKZG73PMDZCJMSFRD7DQEMI4FKDH7CGDSV4W6FHCRBCQAVVJY',
  tokenMessengerMinter: 'CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP',
  /** Circle's attestation service for testnets. */
  iris: 'https://iris-api-sandbox.circle.com',
}

/**
 * Where USDC can come from: testnets with CCTP V2, each checked on chain (domain, contracts,
 * USDC). `lookback` is how many blocks to read the first time a chain is followed, and `span` the
 * most to read at once (public EVM RPCs cap log ranges). Circle has no Sui-to-Stellar route.
 */
export const CCTP_SOURCES = {
  baseSepolia: {
    kind: 'evm',
    name: 'Base Sepolia',
    domain: 6,
    chainId: 84532,
    rpc: 'https://base-sepolia-rpc.publicnode.com',
    tokenMessenger: '0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA',
    usdc: '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
    explorer: 'https://sepolia.basescan.org',
    cluster: '',
    lookback: 300,
    span: 2000,
  },
  ethereumSepolia: {
    kind: 'evm',
    name: 'Ethereum Sepolia',
    domain: 0,
    chainId: 11155111,
    rpc: 'https://ethereum-sepolia-rpc.publicnode.com',
    tokenMessenger: '0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA',
    usdc: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238',
    explorer: 'https://sepolia.etherscan.io',
    cluster: '',
    lookback: 300,
    span: 2000,
  },
  arcTestnet: {
    kind: 'evm',
    name: 'Arc',
    domain: 26,
    chainId: 5042002,
    rpc: 'https://rpc.testnet.arc.io',
    tokenMessenger: '0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA',
    // USDC is Arc's gas token; this is its ERC-20 interface (6 decimals).
    usdc: '0x3600000000000000000000000000000000000000',
    explorer: 'https://explorer.testnet.arc.io',
    cluster: '',
    lookback: 300,
    span: 2000,
  },
  solanaDevnet: {
    kind: 'solana',
    name: 'Solana Devnet',
    domain: 5,
    chainId: null,
    rpc: 'https://api.devnet.solana.com',
    tokenMessenger: 'CCTPV2vPZJS2u2BBsUoscuikbYjnpFmbFsvVuJdgUMQe',
    /** The program's account for Stellar: derived from "remote_token_messenger" and "27". */
    stellarMessenger: '7rFyL6KPFT6DtREZbbtQCYHinYtWCUS6WXqtw5EC3bQF',
    usdc: '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU',
    explorer: 'https://explorer.solana.com',
    cluster: '?cluster=devnet',
    lookback: 1500,
    span: 250_000,
  },
} as const
export type CctpSource = keyof typeof CCTP_SOURCES
export type EvmSource = Exclude<CctpSource, 'solanaDevnet'>

/** A Stellar contract address as the 32-byte hex CCTP wants for mintRecipient/destinationCaller. */
export function contractBytes32(contract: string): `0x${string}` {
  if (!StrKey.isValidContract(contract)) throw new Error(`${contract} is not a contract address`)
  return `0x${Buffer.from(StrKey.decodeContract(contract)).toString('hex')}`
}

/**
 * The hook that tells the forwarder who gets the USDC: 24 zero bytes, a uint32 version (0), a
 * uint32 length, then the recipient's address as text (G..., C... or M...).
 */
export function forwarderHookData(recipient: string): `0x${string}` {
  const ok =
    StrKey.isValidEd25519PublicKey(recipient) ||
    StrKey.isValidContract(recipient) ||
    StrKey.isValidMed25519PublicKey(recipient)
  if (!ok) throw new Error(`${recipient} is not a Stellar address`)
  const text = Buffer.from(recipient, 'utf8')
  const out = Buffer.alloc(32 + text.length)
  out.writeUInt32BE(0, 24)
  out.writeUInt32BE(text.length, 28)
  text.copy(out, 32)
  return `0x${out.toString('hex')}`
}

/** The Stellar account a forwarder hook names, or null if it isn't a valid one. */
export function hookRecipient(hook: Buffer): string | null {
  if (hook.length < 32) return null
  if (!hook.subarray(0, 24).every((x) => x === 0) || hook.readUInt32BE(24) !== 0) return null
  const end = 32 + hook.readUInt32BE(28)
  if (hook.length < end) return null
  const to = hook.toString('utf8', 32, end)
  return StrKey.isValidContract(to) || StrKey.isValidEd25519PublicKey(to) ? to : null
}

/** What a CCTP V2 burn message says, read from its bytes. */
export interface CctpMessage {
  sourceDomain: number
  destinationDomain: number
  nonce: string
  /** Who may submit it on the destination (here: the forwarder), as 32-byte hex. */
  destinationCaller: string
  mintRecipient: string
  /** In six-decimal units, as CCTP messages always are. */
  amount6: bigint
  maxFee6: bigint
  feeExecuted6: bigint
  /** The Stellar account the forwarder pays, from the hook; null if there is no valid hook. */
  forwardTo: string | null
}

const u32 = (b: Buffer, at: number) => b.readUInt32BE(at)
const word = (b: Buffer, at: number) => `0x${b.subarray(at, at + 32).toString('hex')}`
const uint256 = (b: Buffer, at: number) => BigInt(word(b, at))

/**
 * Read a CCTP V2 message. Header: version, source and destination domains, nonce, sender,
 * recipient, destination caller, two finality thresholds (148 bytes). Body (a burn): version,
 * burn token, mint recipient, amount, sender, max fee, fee executed, expiry, then the hook.
 * Circle's API leaves the Stellar fields empty, so Swipe reads the bytes itself.
 */
export function parseCctpMessage(hex: string): CctpMessage {
  const m = Buffer.from(hex.replace(/^0x/, ''), 'hex')
  if (m.length < 148 + 228) throw new Error('not a CCTP V2 burn message')
  const body = 148
  const hook = m.subarray(body + 228)
  let forwardTo: string | null = null
  if (hook.length >= 32 && hook.subarray(0, 24).every((x) => x === 0) && u32(hook, 24) === 0) {
    const len = u32(hook, 28)
    if (hook.length >= 32 + len) forwardTo = hook.subarray(32, 32 + len).toString('utf8')
  }
  return {
    sourceDomain: u32(m, 4),
    destinationDomain: u32(m, 8),
    nonce: word(m, 12),
    destinationCaller: word(m, 108),
    mintRecipient: word(m, body + 36),
    amount6: uint256(m, body + 68),
    maxFee6: uint256(m, body + 132),
    feeExecuted6: uint256(m, body + 164),
    forwardTo,
  }
}

export interface Attested {
  status: 'pending' | 'complete'
  message: string | null
  attestation: string | null
}

/**
 * Circle's attestation for a burn transaction, or null if Circle hasn't seen it yet. Ask again
 * every few seconds; Circle allows 40 requests a second.
 */
export async function fetchAttestation(
  sourceDomain: number,
  txHash: string,
): Promise<Attested | null> {
  const res = await fetch(
    `${CCTP_TESTNET.iris}/v2/messages/${sourceDomain}?transactionHash=${encodeURIComponent(txHash)}`,
  )
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`Circle's attestation service answered ${res.status}`)
  const body = (await res.json()) as {
    messages?: { status: string; message: string; attestation: string }[]
  }
  const m = body.messages?.[0]
  if (!m) return null
  const complete = m.status === 'complete' && m.attestation && m.attestation !== 'PENDING'
  return {
    status: complete ? 'complete' : 'pending',
    message: m.message && m.message !== '0x' ? m.message : null,
    attestation: complete ? m.attestation : null,
  }
}

/**
 * Mint the attested USDC on Stellar and forward it to the hook's account, the fee paid by
 * Swipe's sponsor. Anyone may call the forwarder; the message itself decides who is paid.
 */
export async function mintAndForward(
  message: string,
  attestation: string,
  sponsor: Keypair,
): Promise<Submitted> {
  const call = Operation.invokeContractFunction({
    contract: CCTP_TESTNET.forwarder,
    function: 'mint_and_forward',
    args: [
      xdr.ScVal.scvBytes(Buffer.from(message.replace(/^0x/, ''), 'hex')),
      xdr.ScVal.scvBytes(Buffer.from(attestation.replace(/^0x/, ''), 'hex')),
    ],
  }) as unknown as xdr.Operation
  const body = call.body
  if (body.type !== 'invokeHostFunction') throw new Error('not a contract call')
  // No account authorizes this call: the attestation is the authority.
  return submitSponsored(body.invokeHostFunctionOp.hostFunction, [], sponsor)
}

/** Six-decimal CCTP units to Stellar's seven: the forwarder scales by ten. */
export const toStellarUnits = (amount6: bigint) => amount6 * 10n

/** For checks: is this message's mint going through Circle's forwarder on Stellar testnet? */
export function viaForwarder(m: CctpMessage): boolean {
  const f = contractBytes32(CCTP_TESTNET.forwarder)
  return (
    m.destinationDomain === STELLAR_DOMAIN &&
    m.mintRecipient.toLowerCase() === f &&
    m.destinationCaller.toLowerCase() === f
  )
}

/*
 * Watching the source chains. Swipe reads Circle's Token Messenger logs on Base, Ethereum and Arc for
 * burns to Stellar through the forwarder, so money sent to a Swipe account arrives without
 * anyone telling Swipe about it.
 */

/** keccak256("DepositForBurn(address,uint256,address,bytes32,uint32,bytes32,bytes32,uint256,uint32,bytes)") */
export const DEPOSIT_FOR_BURN = '0x0c8c1cbdc5190613ebd485511d4e2812cfa45eecb79d845893331fedad5130a5'

/** A burn on a source chain headed for a Stellar account through Circle's forwarder. */
export interface BurnSeen {
  txHash: string
  block: number
  amount6: bigint
  maxFee6: bigint
  /** The Stellar account the hook names. */
  forwardTo: string
}

async function evm<T>(url: string, method: string, params: unknown[]): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
  const body = (await res.json()) as { result?: T; error?: { message: string } }
  if (!res.ok || body.error) throw new Error(`${method}: ${body.error?.message ?? res.status}`)
  return body.result as T
}

/** The latest block a source chain's RPC knows. */
export async function evmHead(source: EvmSource): Promise<number> {
  return Number(await evm<string>(CCTP_SOURCES[source].rpc, 'eth_blockNumber', []))
}

/**
 * Read a DepositForBurn log: topics are burnToken, depositor and minFinalityThreshold; data is
 * amount, mintRecipient, destinationDomain, destinationTokenMessenger, destinationCaller, maxFee,
 * then hookData (dynamic). Returns null for anything that isn't for Stellar via the forwarder.
 */
export function parseBurnLog(log: {
  transactionHash: string
  blockNumber: string
  data: string
}): BurnSeen | null {
  const d = Buffer.from(log.data.replace(/^0x/, ''), 'hex')
  if (d.length < 256) return null
  const w = (i: number) => d.subarray(i * 32, i * 32 + 32)
  const f = contractBytes32(CCTP_TESTNET.forwarder).slice(2)
  if (w(2).readUInt32BE(28) !== STELLAR_DOMAIN) return null
  if (w(1).toString('hex') !== f || w(4).toString('hex') !== f) return null
  const off = Number(BigInt(`0x${w(6).toString('hex')}`))
  const len = Number(BigInt(`0x${d.subarray(off, off + 32).toString('hex')}`))
  const hook = d.subarray(off + 32, off + 32 + len)
  const forwardTo = hookRecipient(hook)
  if (!forwardTo) return null
  return {
    txHash: log.transactionHash.toLowerCase(),
    block: Number(log.blockNumber),
    amount6: BigInt(`0x${w(0).toString('hex')}`),
    maxFee6: BigInt(`0x${w(5).toString('hex')}`),
    forwardTo,
  }
}

/** Burns to Stellar through the forwarder in a block range (inclusive) on a source chain. */
export async function evmBurns(
  source: EvmSource,
  fromBlock: number,
  toBlock: number,
): Promise<BurnSeen[]> {
  const s = CCTP_SOURCES[source]
  const logs = await evm<{ transactionHash: string; blockNumber: string; data: string }[]>(
    s.rpc,
    'eth_getLogs',
    [
      {
        address: s.tokenMessenger,
        topics: [DEPOSIT_FOR_BURN],
        fromBlock: `0x${fromBlock.toString(16)}`,
        toBlock: `0x${toBlock.toString(16)}`,
      },
    ],
  )
  return logs.map(parseBurnLog).filter((b): b is BurnSeen => b !== null)
}

/** Has Stellar already received this message? (Anyone may submit it, so someone may have.) */
export async function cctpNonceUsed(nonce: string, feeSource: string): Promise<boolean> {
  const tx = new TransactionBuilder(await server().getAccount(feeSource), {
    fee: '100',
    networkPassphrase: network.passphrase,
  })
    .addOperation(
      Operation.invokeContractFunction({
        contract: CCTP_TESTNET.messageTransmitter,
        function: 'is_nonce_used',
        args: [xdr.ScVal.scvBytes(Buffer.from(nonce.replace(/^0x/, ''), 'hex'))],
      }),
    )
    .setTimeout(30)
    .build()
  const sim = await simulate(tx)
  if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error)
  return Boolean(scValToNative(sim.result?.retval as xdr.ScVal))
}
