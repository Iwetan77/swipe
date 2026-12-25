import { Address, nativeToScVal, type xdr } from '@stellar/stellar-sdk'
import {
  ChainRejected,
  cancelInvoiceScoped,
  cctpNonceUsed,
  classicRecipient,
  contracts,
  contractWasm,
  createInvoiceScoped,
  creditOnce,
  ensureUsdc,
  evmBurns,
  evmHead,
  fetchAttestation,
  findPayout,
  findSend,
  isAllFrozen,
  isMainnet,
  latestLedger,
  mintAndForward,
  payWithKey,
  prepareOwnerAction,
  preparePay,
  preparePayout,
  prepareSend,
  readInvoice,
  readKeyRule,
  readPayoutResults,
  readSpendKey,
  sendTestDollars,
  settleInvoice,
  signWithScopedKey,
  solanaBurns,
  solanaHead,
  submitSponsored,
  tokenBalance,
  txState,
  wouldAccept,
} from '@swipe/chain'
import type { ChainPort } from './chain-port.js'
import { sponsorKeypair } from './config.js'

/** The ChainPort that talks to Stellar. */
export const liveChain: ChainPort = {
  contractWasm,
  txState,
  findSend,
  sendTestDollars: (to, units) => sendTestDollars(sponsorKeypair(), to, units),

  async settleInvoice(terms) {
    const sponsor = sponsorKeypair()
    // On testnet Swipe buys the test dollars it needs; on mainnet it pays from what it holds.
    if (!isMainnet && terms.token === contracts.usdc) await ensureUsdc(sponsor, terms.amount)
    return settleInvoice(sponsor, terms)
  },

  async creditOnce(batch, to, amount) {
    const sponsor = sponsorKeypair()
    if (!isMainnet) await ensureUsdc(sponsor, amount)
    return creditOnce(sponsor, batch, to, amount)
  },

  classicRecipient,

  async prepareSend(terms) {
    const call = await prepareSend(terms, sponsorKeypair().publicKey())
    return {
      func: call.func.toXdr('base64'),
      auth: call.auth.map((a) => a.toXdr('base64')),
      latestLedger: call.latestLedger,
    }
  },

  usdcOf: (account) => tokenBalance(contracts.usdc, account, sponsorKeypair().publicKey()),

  createInvoice: (business, inv) =>
    createInvoiceScoped(
      business,
      { id: inv.id, token: inv.token, amount: inv.amount },
      inv.expiresAt,
      sponsorKeypair(),
    ),

  cancelInvoice: (business, id) => cancelInvoiceScoped(business, id, sponsorKeypair()),

  async readInvoice(merchant, id) {
    try {
      return await readInvoice(merchant, id, sponsorKeypair().publicKey())
    } catch (err) {
      if (err instanceof ChainRejected && err.message === 'NotFound') return null
      throw err
    }
  },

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

  payWithKey: (p) => payWithKey(p, sponsorKeypair()),

  async readSpendKey(account, ruleId) {
    try {
      return await readSpendKey(account, ruleId, sponsorKeypair().publicKey())
    } catch (err) {
      if (err instanceof ChainRejected && /not a Swipe key/.test(err.message)) return null
      throw err
    }
  },

  readKeyRule: (account, ruleId) => readKeyRule(account, ruleId, sponsorKeypair().publicKey()),

  allKeysFrozen: (account) => isAllFrozen(account, sponsorKeypair().publicKey()),

  async prepareOwnerAction(account, action) {
    const call = await prepareOwnerAction(account, action, sponsorKeypair().publicKey())
    return {
      func: call.func.toXdr('base64'),
      auth: call.auth.map((a) => a.toXdr('base64')),
      latestLedger: call.latestLedger,
    }
  },

  async preparePayout(account, batch, token, lines) {
    const call = await preparePayout(account, batch, token, lines, sponsorKeypair().publicKey())
    return {
      func: call.func.toXdr('base64'),
      auth: call.auth.map((a) => a.toXdr('base64')),
      latestLedger: call.latestLedger,
    }
  },

  findPayout: (account, batch, since) =>
    findPayout(account, batch, since, sponsorKeypair().publicKey()),
  readPayoutResults,

  cctpAttestation: fetchAttestation,
  cctpMint: (message, attestation) => mintAndForward(message, attestation, sponsorKeypair()),
  cctpNonceUsed: (nonce) => cctpNonceUsed(nonce, sponsorKeypair().publicKey()),
  cctpHead: (source) => (source === 'solanaDevnet' ? solanaHead() : evmHead(source)),
  cctpBurns: (source, from, to) =>
    source === 'solanaDevnet' ? solanaBurns(from, to) : evmBurns(source, from, to),

  latestLedger,
}
