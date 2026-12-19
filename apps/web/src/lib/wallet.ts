'use client'

import { Keypair, type Operation, xdr } from '@stellar/stellar-sdk'
import {
  contracts,
  passkeyKit,
  recordDeployment,
  signForAccount,
  smartAccounts,
} from '@swipe/chain/browser'
import {
  createCallContractContext,
  createEd25519Signer,
  LocalStorageAdapter,
  type SmartAccountKit,
} from 'smart-account-kit'
import { api } from './api'

/*
 * The visitor's passkey account, in their browser. The passkey lives on their device; the
 * account is a contract on Stellar. Swipe's relay pays every network fee.
 */

export interface Wallet {
  credentialId: string
  contractId: string
}

const SAVED = 'swipe.wallet'
let instance: SmartAccountKit | null = null

export const kit = () => {
  instance ??= passkeyKit(undefined, new LocalStorageAdapter())
  return instance
}

export function savedWallet(): Wallet | null {
  try {
    const raw = localStorage.getItem(SAVED)
    return raw ? (JSON.parse(raw) as Wallet) : null
  } catch {
    return null
  }
}

const relay = (func: string, auth: string[]) =>
  api<{ hash: string; ledger: number | null }>('/v1/relay', {
    method: 'POST',
    json: { func, auth },
  })

/** Make a passkey (the device asks for a fingerprint or face) and deploy its account. */
export async function createWallet(name: string): Promise<Wallet> {
  const k = kit()
  const created = await k.createWallet('Swipe', name, { autoSubmit: false })
  if (!created.relayerPayload) throw new Error('The account could not be prepared.')
  const sent = await relay(created.relayerPayload.func, created.relayerPayload.auth)
  await recordDeployment(k, created.credentialId, {
    hash: sent.hash,
    ledger: sent.ledger ?? undefined,
  })
  const wallet = { credentialId: created.credentialId, contractId: created.contractId }
  await k.connectWallet(wallet)
  localStorage.setItem(SAVED, JSON.stringify(wallet))
  return wallet
}

/** Reconnect the account this browser made before, if any. */
export async function connectSaved(): Promise<Wallet | null> {
  const w = savedWallet()
  if (!w) return null
  await kit().connectWallet(w)
  return w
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
