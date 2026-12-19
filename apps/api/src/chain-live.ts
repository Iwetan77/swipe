import { Address, nativeToScVal, type xdr } from '@stellar/stellar-sdk'
import {
  cancelInvoiceScoped,
  contracts,
  contractWasm,
  createInvoiceScoped,
  preparePay,
  sendTestDollars,
  signWithScopedKey,
  submitSponsored,
  wouldAccept,
} from '@swipe/chain'
import type { ChainPort } from './chain-port.js'
import { sponsorKeypair } from './config.js'

/** The ChainPort that talks to Stellar. */
export const liveChain: ChainPort = {
  contractWasm,
  sendTestDollars: (to, units) => sendTestDollars(sponsorKeypair(), to, units),

  createInvoice: (business, inv) =>
    createInvoiceScoped(
      business,
      { id: inv.id, token: inv.token, amount: inv.amount },
      inv.expiresAt,
      sponsorKeypair(),
    ),

  cancelInvoice: (business, id) => cancelInvoiceScoped(business, id, sponsorKeypair()),

  async checkInvoicingKey(business) {
    // Sign a `create` for an id nobody will use, and ask the chain whether it would accept it.
    // That proves the key is on the account under an active rule that covers the registry.
    try {
      const probeId = 2n ** 63n + BigInt(Date.now())
      const args = [
        new Address(business.account).toScVal(),
        nativeToScVal(probeId, { type: 'u64' }),
        new Address(contracts.usdc).toScVal(),
        nativeToScVal(1n, { type: 'i128' }),
        nativeToScVal(0n, { type: 'u64' }),
      ]
      const { func, auth } = await signWithScopedKey(
        business.account,
        business.ruleId,
        business.secret,
        contracts.invoiceRegistry,
        'create',
        args,
        sponsorKeypair().publicKey(),
      )
      return await wouldAccept(func, auth, sponsorKeypair().publicKey())
    } catch {
      return false
    }
  },

  async preparePay(payer, terms) {
    const call = await preparePay(payer, terms, sponsorKeypair().publicKey())
    return {
      func: call.func.toXdr('base64'),
      auth: call.auth.map((a) => a.toXdr('base64')),
      latestLedger: call.latestLedger,
    }
  },

  submitSponsored: (func: xdr.HostFunction, auth: xdr.SorobanAuthorizationEntry[]) =>
    submitSponsored(func, auth, sponsorKeypair()),
}
