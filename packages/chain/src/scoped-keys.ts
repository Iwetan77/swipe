import {
  type Keypair,
  Operation as Op,
  type Operation,
  rpc,
  TransactionBuilder,
  type xdr,
} from '@stellar/stellar-sdk'
import {
  createCallContractContext,
  createEd25519Signer,
  Ed25519Signer,
  KNOWN_AUTH_DIGEST_SCHEMES,
  type SmartAccountKit,
  signAuthEntryWithSigners,
} from 'smart-account-kit'
import { countCalls, entryAddress } from './account.js'
import { network, smartAccounts } from './network.js'
import { ChainRejected, type Submitted, server, simulate, submitSponsored } from './submit.js'

/**
 * Scoped keys: an Ed25519 key added to a smart account as the only signer of a context rule
 * that covers one contract. With it, a server can make that contract's calls for the account
 * (e.g. create invoices in the registry) and nothing else: any other call, like a token
 * transfer, needs a different rule and its signers (the owner's passkey).
 */

const signScheme = () => {
  const scheme = KNOWN_AUTH_DIGEST_SCHEMES[smartAccounts.accountWasmHash]
  if (!scheme) throw new Error(`no auth digest scheme known for ${smartAccounts.accountWasmHash}`)
  return scheme
}

/**
 * The account owner (passkey) adds a rule letting `key` act on `contract` only. Returns the
 * new rule's id. One passkey approval; the fee is sponsored.
 */
export async function addScopedKey(
  kit: SmartAccountKit,
  contract: string,
  key: Keypair,
  name: string,
  sponsor: Keypair,
  validUntilLedger?: number,
): Promise<{ ruleId: number; tx: Submitted }> {
  const signer = createEd25519Signer(smartAccounts.ed25519Verifier, key.rawPublicKey())
  const assembled = await kit.rules.add(
    createCallContractContext(contract),
    name,
    [signer],
    new Map(),
    validUntilLedger,
  )
  const signed = await kit.signAdmin(assembled)
  const op = signed.built?.operations[0] as Operation.InvokeHostFunction | undefined
  if (!op) throw new Error('rule transaction has no operation')
  const tx = await submitSponsored(op.func, op.auth ?? [], sponsor)
  const rules = await kit.rules.list()
  const rule = rules.filter((r) => r.name === name).sort((a, b) => b.id - a.id)[0]
  if (!rule) throw new Error(`rule "${name}" not found after adding it`)
  return { ruleId: rule.id, tx }
}

/**
 * Call `contract.fn(args)` with `account` authorizing through the scoped key's rule, with the
 * fee sponsored. The account owner isn't asked; the chain refuses if the call needs more
 * than the rule allows.
 */
export async function invokeWithScopedKey(
  account: string,
  ruleId: number,
  secret: string,
  contract: string,
  fn: string,
  args: xdr.ScVal[],
  sponsor: Keypair,
): Promise<Submitted> {
  const s = server()
  const tx = new TransactionBuilder(await s.getAccount(sponsor.publicKey()), {
    fee: '1000000',
    networkPassphrase: network.passphrase,
  })
    .addOperation(Op.invokeContractFunction({ contract, function: fn, args }))
    .setTimeout(60)
    .build()
  const sim = await simulate(tx)
  if (rpc.Api.isSimulationError(sim)) throw new ChainRejected(sim.error)
  const signer = Ed25519Signer.fromSecret(secret, smartAccounts.ed25519Verifier)
  const auth: xdr.SorobanAuthorizationEntry[] = []
  for (const entry of sim.result?.auth ?? []) {
    if (entryAddress(entry) !== account) {
      auth.push(entry)
      continue
    }
    auth.push(
      await signAuthEntryWithSigners(entry, [signer], {
        networkPassphrase: network.passphrase,
        authDigestScheme: signScheme(),
        contextRuleIds: Array(countCalls(entry.rootInvocation)).fill(ruleId),
        expiration: sim.latestLedger + 60,
      }),
    )
  }
  const op = tx.operations[0] as Operation.InvokeHostFunction
  return submitSponsored(op.func, auth, sponsor)
}
