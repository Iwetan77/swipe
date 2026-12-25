'use client'

import { Keypair, type Operation, xdr } from '@stellar/stellar-sdk'
import {
  contracts,
  isSend,
  passkeyKit,
  recordDeployment,
  rulesScVal,
  type SpendRules,
  signForAccount,
  smartAccounts,
} from '@swipe/chain/browser'
import {
  createCallContractContext,
  createEd25519Signer,
  LocalStorageAdapter,
  type SmartAccountKit,
} from 'smart-account-kit'
import { api, type Refund, SwipeApiError, type Withdrawal } from './api'
import { NotChecked, patientPasskeys } from './focus'

/*
 * The visitor's passkey account, in their browser. The passkey lives on their device; the
 * account is a contract on Stellar. Swipe's relay pays every network fee.
 */

export interface Wallet {
  credentialId: string
  contractId: string
}

/** The account as this browser keeps it: enough to open it again whatever the kit has lost. */
interface Saved extends Wallet {
  /** Missing on accounts saved before this was kept. */
  born?: { hash: string; ledger: number | null; publicKey: number[] }
}

/** The person's own account in this browser: what they pay from. */
const SAVED = 'swipe.wallet'
/** Shops opened in this browser. Kept apart, so opening one never takes the person's own away. */
const SHOPS = 'swipe.shops'
let instance: SmartAccountKit | null = null

export const kit = () => {
  patientPasskeys()
  instance ??= passkeyKit(undefined, new LocalStorageAdapter())
  return instance
}

function saved(): Saved | null {
  try {
    const raw = localStorage.getItem(SAVED)
    return raw ? (JSON.parse(raw) as Saved) : null
  } catch {
    return null
  }
}

function shops(): Saved[] {
  try {
    const list = JSON.parse(localStorage.getItem(SHOPS) ?? '[]') as Saved[]
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

/** Any account this browser holds the passkey of: the person's own, or a shop. */
const find = (contractId: string) =>
  // Shops opened before the two were kept apart sit where the person's own account goes.
  [saved(), ...shops()].find((w) => w?.contractId === contractId) ?? null

export const holdsAccount = (contractId: string) => find(contractId) !== null

export function savedWallet(): Wallet | null {
  const w = saved()
  return w ? { credentialId: w.credentialId, contractId: w.contractId } : null
}

/** This browser has an account but could not open it. The account and its money are untouched. */
export class AccountNotOpened extends Error {
  constructor(cause: unknown) {
    super('Your Swipe account is safe, but it did not open just now. Try again.', { cause })
    this.name = 'AccountNotOpened'
  }
}

async function open(w: Saved): Promise<Wallet> {
  const wallet = { credentialId: w.credentialId, contractId: w.contractId }
  const k = kit()
  for (let attempt = 1; ; attempt++) {
    try {
      if (w.born)
        await recordDeployment(k, {
          ...wallet,
          publicKey: new Uint8Array(w.born.publicKey),
          hash: w.born.hash,
          ledger: w.born.ledger ?? undefined,
        })
      await k.connectWallet(wallet)
      return wallet
    } catch (err) {
      // The person closed the prompt, or never saw it: that is not a broken account.
      if (err instanceof NotChecked) throw err
      console.warn('account not opened', err)
      if (attempt === 2) throw new AccountNotOpened(err)
    }
  }
}

const relay = (func: string, auth: string[]) =>
  api<{ hash: string; ledger: number | null }>('/v1/relay', {
    method: 'POST',
    json: { func, auth },
  }).catch((err) => {
    // The API passes on the network's own words, for agents and scripts to read. People get ours.
    if (err instanceof SwipeApiError && err.code === 'refused') {
      console.warn('refused', err.message)
      throw new SwipeApiError(err.status, err.code, 'That didn’t go through. Try again.')
    }
    throw err
  })

async function create(name: string, keep: (w: Saved) => void): Promise<Wallet> {
  const k = kit()
  const created = await k.createWallet('Swipe', name, { autoSubmit: false })
  if (!created.relayerPayload) throw new Error('The account could not be prepared.')
  const sent = await relay(created.relayerPayload.func, created.relayerPayload.auth)
  const wallet: Saved = {
    credentialId: created.credentialId,
    contractId: created.contractId,
    born: { hash: sent.hash, ledger: sent.ledger, publicKey: Array.from(created.publicKey) },
  }
  // Kept before it is opened: if opening fails, the next try opens this account, not a new one.
  keep(wallet)
  return open(wallet)
}

/** Make the person's own account: a passkey (their fingerprint or face), and its contract. */
export const createWallet = (name: string) =>
  create(name, (w) => localStorage.setItem(SAVED, JSON.stringify(w)))

/** Make a shop's account the same way, beside whatever accounts are here already. */
export const createShopWallet = (name: string) =>
  create(name, (w) => localStorage.setItem(SHOPS, JSON.stringify([...shops(), w])))

/** Open one particular account with its passkey. Throws if this browser doesn't hold it. */
export async function connectAccount(contractId: string): Promise<Wallet> {
  const w = find(contractId)
  if (!w) throw new Error('This account’s passkey is on another device.')
  return open(w)
}

/** Reconnect the account this browser made before, if any. Throws if it is there but won't open. */
export async function connectSaved(): Promise<Wallet | null> {
  const w = saved()
  return w ? open(w) : null
}

/** Sign a payment's authorizations with the passkey. Returns base64 XDR entries. */
export async function signPayment(wallet: Wallet, auth: string[], latestLedger: number) {
  const entries = auth.map((a) => xdr.SorobanAuthorizationEntry.fromXdr(a, 'base64'))
  // Valid for about five minutes of ledgers: long enough to submit, short enough to be useless later.
  const signed = await signForAccount(kit(), wallet.contractId, entries, latestLedger + 60)
  return signed.map((e) => e.toXDR('base64'))
}

/**
 * Let Swipe create invoices for this account: add the business's invoicing key as the only
 * signer of a rule that covers the invoice registry and nothing else. One passkey approval.
 * Returns the new rule's id.
 */
export async function addInvoicingKey(publicKey: string): Promise<number> {
  const k = kit()
  const signer = createEd25519Signer(
    smartAccounts.ed25519Verifier,
    Keypair.fromPublicKey(publicKey).rawPublicKey(),
  )
  const assembled = await k.rules.add(
    createCallContractContext(contracts.invoiceRegistry),
    'swipe-invoicing',
    [signer],
    new Map(),
  )
  const signed = await k.signAdmin(assembled)
  const op = signed.built?.operations[0] as Operation.InvokeHostFunction | undefined
  if (!op) throw new Error('The rule could not be prepared.')
  await relay(
    op.func.toXDR('base64'),
    (op.auth ?? []).map((a) => a.toXDR('base64')),
  )
  const rules = await k.rules.list()
  const rule = rules.filter((r) => r.name === 'swipe-invoicing').sort((a, b) => b.id - a.id)[0]
  if (!rule) throw new Error('The rule did not appear on the account.')
  return rule.id
}

/** Submit a rule change the passkey just signed (an assembled admin transaction). */
async function relayAdmin(signed: { built?: { operations: unknown[] } }) {
  const op = signed.built?.operations[0] as Operation.InvokeHostFunction | undefined
  if (!op) throw new Error('The change could not be prepared.')
  return relay(
    op.func.toXDR('base64'),
    (op.auth ?? []).map((a) => a.toXDR('base64')),
  )
}

/**
 * Add a spend key to this account: a rule on one token whose only signer is the key, with
 * Swipe's spend policy holding its limits. One passkey approval. Returns the rule's id.
 */
export async function addSpendKey(key: {
  publicKey: string
  name: string
  token: string
  rules: SpendRules
  validUntilLedger: number | null
}): Promise<number> {
  const k = kit()
  const signer = createEd25519Signer(
    smartAccounts.ed25519Verifier,
    Keypair.fromPublicKey(key.publicKey).rawPublicKey(),
  )
  // The rule's name on-chain: unique per key, so it can be found again after adding.
  const name = `swipe-${key.publicKey.slice(0, 12)}`
  const assembled = await k.rules.add(
    createCallContractContext(key.token),
    name,
    [signer],
    new Map<string, unknown>([[contracts.spendPolicy, rulesScVal(key.rules)]]),
    key.validUntilLedger ?? undefined,
  )
  await relayAdmin(await k.signAdmin(assembled))
  const rules = await k.rules.list()
  const rule = rules.filter((r) => r.name === name).sort((a, b) => b.id - a.id)[0]
  if (!rule) throw new Error('The key did not appear on the account.')
  return rule.id
}

/** The rule a key already has on the account, if an earlier try got that far. */
export async function findSpendKey(publicKey: string): Promise<number | null> {
  const name = `swipe-${publicKey.slice(0, 12)}`
  const rules = (await kit().rules.list()).filter((r) => r.name === name)
  return rules.sort((a, b) => b.id - a.id)[0]?.id ?? null
}

/** Take a key off the account for good: its rule (and its policy state) is removed. */
export async function removeSpendKey(ruleId: number) {
  const k = kit()
  await relayAdmin(await k.signAdmin(await k.rules.remove(ruleId)))
}

/**
 * Sign an owner action Swipe prepared (freeze, approve, change rules) with the passkey and send
 * it through the relay. Returns the transaction hash.
 */
export async function signAndSend(
  wallet: Wallet,
  call: { func: string; auth: string[]; latest_ledger: number },
): Promise<string> {
  const signed = await signPayment(wallet, call.auth, call.latest_ledger)
  return (await relay(call.func, signed)).hash
}

type Prepared = { func: string; auth: string[]; latest_ledger: number }

/** Sign a prepared transfer, once it is known to be exactly what the person asked for. */
async function signSend(
  wallet: Wallet,
  call: Prepared,
  to: string,
  amount: string,
  token = contracts.usdc,
) {
  const [whole = '0', part = ''] = amount.split('.')
  const terms = {
    from: wallet.contractId,
    to,
    amount: BigInt(`${whole}${part.padEnd(7, '0')}`),
    token,
  }
  const func = xdr.HostFunction.fromXdr(call.func, 'base64')
  const auth = call.auth.map((a) => xdr.SorobanAuthorizationEntry.fromXdr(a, 'base64'))
  if (!isSend(func, auth, terms)) {
    console.warn('the prepared send is not what was asked for', call)
    throw new SwipeApiError(
      422,
      'mismatch',
      'That didn’t match what you asked for. Nothing was sent.',
    )
  }
  return signPayment(wallet, call.auth, call.latest_ledger)
}

/**
 * Send dollars from an account, signed with its passkey. The prepared call is checked against
 * what the person asked for before the passkey is touched. Returns the transaction hash.
 */
export async function sendDollars(
  wallet: Wallet,
  send: { to: string; amount: string },
  say: (step: string) => void,
): Promise<string> {
  say('Preparing…')
  const call = await api<Prepared>('/v1/sends/prepare', {
    method: 'POST',
    json: { account: wallet.contractId, ...send },
  })
  say('Confirm it’s you…')
  const signed = await signSend(wallet, call, send.to, send.amount)
  say('Sending…')
  return (await relay(call.func, signed)).hash
}

/**
 * Withdraw from an account to a bank or another network, signed with its passkey. `agrees` is
 * asked whether what will arrive is still what the person was shown, before they sign.
 */
export async function withdrawDollars(
  wallet: Wallet,
  ask: { amount: string } & (
    | { method: 'crypto'; coin: string; address: string }
    | { method: 'bank'; bank_code: string; account_number: string }
  ),
  agrees: (w: Withdrawal) => boolean,
  say: (step: string) => void,
): Promise<Withdrawal> {
  say('Preparing…')
  const w = await api<Withdrawal & Prepared & { pay_to: string }>('/v1/withdrawals', {
    method: 'POST',
    json: { account: wallet.contractId, ...ask },
  })
  if (!agrees(w))
    throw new SwipeApiError(
      409,
      'price_moved',
      'The price just moved, so nothing was sent. Look at the new amount and swipe again.',
    )
  say('Confirm it’s you…')
  const signed = await signSend(wallet, w, w.pay_to, ask.amount)
  say('Sending…')
  return api<Withdrawal>(`/v1/withdrawals/${w.id}/submit`, {
    method: 'POST',
    json: { func: w.func, auth: signed },
  })
}

/**
 * Send a refund, signed with the business's passkey: back to where the money came from, or to the
 * address the customer gave.
 */
export async function sendRefund(
  wallet: Wallet,
  refund: Refund,
  to: string | null,
  say: (step: string) => void,
): Promise<Refund> {
  say('Preparing…')
  const call = await api<Refund & Prepared>(`/v1/refunds/${refund.id}/prepare`, {
    method: 'POST',
    json: to ? { to } : {},
  })
  const where = to ?? refund.came_from
  if (!where) throw new Error('A refund needs somewhere to go.')
  say('Confirm it’s you…')
  const token = refund.asset === 'EURC' ? contracts.eurc : contracts.usdc
  const signed = await signSend(wallet, call, where, refund.amount, token)
  say('Sending it back…')
  return api<Refund>(`/v1/refunds/${refund.id}/submit`, {
    method: 'POST',
    json: { func: call.func, auth: signed },
  })
}
