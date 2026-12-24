import { ApiError } from '../errors.js'

/*
 * Whether an address can belong to a network. A coin sent to an address of the wrong kind is gone,
 * so a mistyped or mismatched one is refused before any money leaves. This checks its shape; only
 * the person knows whether it is theirs.
 */

const B58 = '[1-9A-HJ-NP-Za-km-z]'
const EVM = /^0x[0-9a-fA-F]{40}$/
const HEX64 = /^0x[0-9a-fA-F]{1,64}$/

const SHAPE: Record<string, RegExp> = {
  btc: new RegExp(`^(bc1[a-z0-9]{25,87}|[13]${B58}{25,34})$`),
  eth: EVM,
  base: EVM,
  arb: EVM,
  pol: EVM,
  avax: EVM,
  op: EVM,
  bsc: EVM,
  bera: EVM,
  gnosis: EVM,
  scroll: EVM,
  monad: EVM,
  sol: new RegExp(`^${B58}{32,44}$`),
  tron: new RegExp(`^T${B58}{33}$`),
  ton: /^[A-Za-z0-9_-]{48}$/,
  sui: /^0x[0-9a-fA-F]{64}$/,
  aptos: HEX64,
  starknet: HEX64,
  xrp: new RegExp(`^r${B58}{24,34}$`),
  doge: new RegExp(`^[DA9]${B58}{25,34}$`),
  ltc: new RegExp(`^(ltc1[a-z0-9]{25,87}|[LM3]${B58}{25,34})$`),
  bch: /^(bitcoincash:)?[qp][a-z0-9]{41}$/,
  cardano: /^addr1[a-z0-9]{50,110}$/,
  zec: new RegExp(`^(t[13]${B58}{33}|u1[a-z0-9]{100,250})$`),
  dash: new RegExp(`^[X7]${B58}{33}$`),
  near: /^([a-z0-9_-]+(\.[a-z0-9_-]+)+|[0-9a-f]{64})$/,
}

/** The address, cleaned of spaces around it; throws in plain words if it can't be on `network`. */
export function addressOn(network: string, chain: string, typed: string): string {
  const address = typed.trim()
  if (address.split(/\s+/).length >= 12)
    throw new ApiError(
      422,
      'secret_phrase',
      'Those look like your secret words. Never give them to anyone, or paste them anywhere.',
    )
  const shape = SHAPE[network]
  if (shape && !shape.test(address))
    throw new ApiError(
      422,
      'bad_address',
      `That is not a ${chain} address. Check it and paste it again.`,
    )
  if (!shape) throw new ApiError(422, 'no_such_coin', 'That coin can’t be withdrawn yet.')
  return address
}

/** Networks an address can be checked for. Coins on any other are not offered. */
export const canCheck = (network: string) => network in SHAPE
