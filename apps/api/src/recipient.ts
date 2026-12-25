import { StrKey } from '@stellar/stellar-sdk'
import { accountOf, contracts, smartAccounts } from '@swipe/chain'
import { and, eq, isNotNull } from 'drizzle-orm'
import type { Deps } from './context.js'
import { businesses } from './db/schema.js'
import { ApiError } from './errors.js'

export interface Recipient {
  /** The account the money lands in. */
  account: string
  kind: 'swipe' | 'stellar'
  /** The shop's name, when it is one. */
  name: string | null
}

const no = (code: string, message: string) => new ApiError(422, code, message)

/**
 * Who an address belongs to, or why money must not go there. The network itself stops very little:
 * a transfer to a contract address nobody has deployed succeeds, and the money is gone for good.
 */
export async function readRecipient(deps: Deps, address: string): Promise<Recipient> {
  const account = accountOf(address)
  if (!account) {
    if (StrKey.isValidEd25519SecretSeed(address))
      throw no('secret_key', 'That is a secret key. Never give it to anyone, or paste it anywhere.')
    throw no('bad_address', 'That is not a Swipe or Stellar address. Check it and paste it again.')
  }
  if (StrKey.isValidContract(account)) {
    const own = [contracts.usdc, contracts.eurc, contracts.xlm]
    const code = own.includes(account) ? null : await deps.chain.contractWasm(account)
    if (code !== smartAccounts.accountWasmHash)
      throw no(
        'not_a_wallet',
        'There is no Swipe account at that address. Money sent there is lost.',
      )
    // Anyone can say an account is theirs. Its name is shown only once they have proved it.
    const [shop] = await deps.db
      .select({ name: businesses.name })
      .from(businesses)
      .where(and(eq(businesses.account, account), isNotNull(businesses.invoicingRuleId)))
    return { account, kind: 'swipe', name: shop?.name ?? null }
  }
  const them = await deps.chain.classicRecipient(account)
  if (!them.exists) throw no('no_account', 'There is no Stellar account at that address yet.')
  if (!them.takesUsdc)
    throw no('no_usdc', 'That wallet can’t hold USDC yet. Its owner has to add USDC to it first.')
  // An M... address carries the exchange's id for its customer, which does the memo's job.
  if (them.needsMemo && address === account)
    throw no(
      'needs_memo',
      'That address belongs to an exchange, which needs a memo. Swipe can’t send one, so the money could be lost.',
    )
  return { account, kind: 'stellar', name: null }
}
