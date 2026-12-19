import type { Keypair } from '@stellar/stellar-sdk'
import { Address, xdr } from '@stellar/stellar-sdk'
import { MemoryStorage, SmartAccountKit, type StorageAdapter } from 'smart-account-kit'
import { network, smartAccounts } from './network.js'
import { type Submitted, submitSponsored } from './submit.js'
import type { VirtualPasskey } from './virtual-passkey.js'

/** The account's default context rule: the passkey it was created with (rule id 0). */
export const DEFAULT_RULE = 0

/** A kit for one passkey. In the browser the device is the authenticator; in scripts, a VirtualPasskey. */
export function passkeyKit(
  passkey?: VirtualPasskey,
  storage: StorageAdapter = new MemoryStorage(),
) {
  const kit = new SmartAccountKit({
    rpcUrl: network.rpcUrl,
    networkPassphrase: network.passphrase,
    accountWasmHash: smartAccounts.accountWasmHash,
    webauthnVerifierAddress: smartAccounts.webauthnVerifier,
    ed25519VerifierAddress: smartAccounts.ed25519Verifier,
    storage,
    ...(passkey
      ? {
          webAuthn: {
            startRegistration: passkey.startRegistration as never,
            startAuthentication: passkey.startAuthentication as never,
          },
          rpId: passkey.rpId,
          rpName: 'Swipe',
          allowedOrigins: [passkey.origin],
        }
      : {}),
  })
  stores.set(kit, storage)
  return kit
}

/** The storage each kit was built with, so we can record a deployment we submitted ourselves. */
const stores = new WeakMap<SmartAccountKit, StorageAdapter>()

/**
 * Create a passkey smart account and deploy it with someone else paying the fee. The shared
 * default deployer only signs the deployment's authorization; the sponsor submits.
 */
export async function createPasskeyAccount(
  kit: SmartAccountKit,
  name: string,
  sponsor: Keypair,
): Promise<{ contractId: string; credentialId: string; deploy: Submitted }> {
  const created = await kit.createWallet('Swipe', name, { autoSubmit: false })
  if (!created.relayerPayload)
    throw new Error('expected a relayer payload from the shared deployer')
  const func = xdr.HostFunction.fromXdr(created.relayerPayload.func, 'base64')
  const auth = created.relayerPayload.auth.map((a) =>
    xdr.SorobanAuthorizationEntry.fromXdr(a, 'base64'),
  )
  const deploy = await submitSponsored(func, auth, sponsor)
  // The kit records these itself when it submits; we submitted, so we record them. With them
  // stored, connecting verifies the wallet's birth from this transaction instead of waiting
  // for an indexer to catch up.
  await stores.get(kit)?.update(created.credentialId, {
    deploymentStatus: 'deployed',
    deploymentTransactionHash: deploy.hash,
    creationTransactionHash: deploy.hash,
    creationLedger: deploy.ledger,
  })
  await kit.connectWallet({ credentialId: created.credentialId, contractId: created.contractId })
  return { contractId: created.contractId, credentialId: created.credentialId, deploy }
}

/** Sign each auth entry that belongs to the connected account with its passkey; leave others. */
export async function signForAccount(
  kit: SmartAccountKit,
  contractId: string,
  entries: xdr.SorobanAuthorizationEntry[],
  expiration: number,
  rule = DEFAULT_RULE,
): Promise<xdr.SorobanAuthorizationEntry[]> {
  const out: xdr.SorobanAuthorizationEntry[] = []
  for (const entry of entries) {
    const isOurs = entryAddress(entry) === contractId
    if (!isOurs) {
      out.push(entry)
      continue
    }
    // The account checks one context rule per call it authorizes in this entry (e.g. `pay` and
    // the USDC `transfer` inside it), so it needs one rule id per call.
    const contextRuleIds = Array(countCalls(entry.rootInvocation)).fill(rule)
    out.push(await kit.signAuthEntry(entry, { contextRuleIds, expiration }))
  }
  return out
}

/** The address an auth entry authorizes for (any credentials version), or null for source-account auth. */
export function entryAddress(entry: xdr.SorobanAuthorizationEntry): string | null {
  const c = entry.credentials
  const sc =
    c.type === 'sorobanCredentialsAddress'
      ? c.address.address
      : c.type === 'sorobanCredentialsAddressV2'
        ? c.addressV2.address
        : c.type === 'sorobanCredentialsAddressWithDelegates'
          ? c.addressWithDelegates.addressCredentials.address
          : null
  return sc ? Address.fromScAddress(sc).toString() : null
}

/** How many calls an authorization tree covers (the root and every nested call). */
export function countCalls(inv: xdr.SorobanAuthorizedInvocation): number {
  return 1 + inv.subInvocations.reduce((n, sub) => n + countCalls(sub), 0)
}
