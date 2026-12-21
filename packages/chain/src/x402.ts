import type { ClientStellarSigner } from '@x402/stellar'
import { Ed25519Signer, signAuthEntryWithSigners } from 'smart-account-kit'
import { countCalls, entryAddress } from './account.js'
import { network, smartAccounts } from './network.js'
import { signScheme } from './scoped-keys.js'

/** The x402 network id for the network Swipe runs on. */
export const x402Network = network.name === 'mainnet' ? 'stellar:pubnet' : 'stellar:testnet'

/**
 * An x402 signer that pays from a business smart account with one of its spend keys. The x402
 * client builds a plain token transfer from the account; this signs the account's authorization
 * with the key, through the key's rule, so the account's spend policy decides on-chain whether
 * the payment is inside the key's rules. The key never holds funds of its own.
 */
export function smartAccountX402Signer(key: {
  account: string
  ruleId: number
  secret: string
}): ClientStellarSigner {
  const signer = Ed25519Signer.fromSecret(key.secret, smartAccounts.ed25519Verifier)
  return {
    address: key.account,
    // The x402 client calls this only through the default authorizeEntry, which can't sign for
    // a contract account; authorizeEntry below replaces it.
    signAuthEntry: async () => {
      throw new Error('a smart account signs whole entries, not preimages')
    },
    authorizeEntry: (async (entry, _sign, validUntilLedgerSeq, networkPassphrase) => {
      if (entryAddress(entry) !== key.account) return entry
      return signAuthEntryWithSigners(entry, [signer], {
        networkPassphrase: networkPassphrase ?? network.passphrase,
        authDigestScheme: signScheme(),
        contextRuleIds: Array(countCalls(entry.rootInvocation)).fill(key.ruleId),
        expiration: validUntilLedgerSeq,
      })
    }) as ClientStellarSigner['authorizeEntry'],
  }
}
