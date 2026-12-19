# Decisions

One entry per choice that could reasonably have gone the other way. Newest first.
Format: **decision**, why, cost.

---

### 2026-12-19: One switch between testnet and mainnet

**Decision.** `STELLAR_NETWORK=testnet|mainnet` (default testnet) selects RPC, Horizon,
passphrase, explorer, asset issuers, smart-account contracts and the deployments file
(`DEPLOYMENTS.json` for testnet, `DEPLOYMENTS.mainnet.json` for mainnet). Mainnet issuers were
checked on Horizon: USDC `GA5ZSEJY…KZVN` and EURC `GDHU6WRG…NPP2`, both `home_domain`
circle.com, revocable, no clawback. On mainnet nothing is created or funded automatically and
`STELLAR_RPC_URL` is required.
**Why.** Agba asked for a toggle rather than a testnet-only build. Testnet stays the default
because the submission is judged on testnet and the smart-account kit is unaudited.
**Cost.** Nothing is deployed to mainnet yet; `DEPLOYMENTS.mainnet.json` lists only Circle's
asset contracts, and `verify:onchain` on mainnet fails until contracts are deployed there.

### 2026-12-19: Scripts buy real testnet USDC on the testnet DEX

**Decision.** Scripts fund demo accounts with Circle testnet USDC by a path payment from
Friendbot XLM on the testnet DEX (about 22.5 XLM bought 50 USDC on 2026-12-19). EURC has no DEX
path on testnet, so EURC flows need Circle's faucet by hand.
**Why.** Circle's faucet can't be scripted; the DEX can, and it gives the real asset.
**Cost.** Depends on someone keeping offers on the testnet DEX; if the path dries up, the
script fails loudly and says so.

### 2026-12-19: Contracts on soroban-sdk 30.0.0, CLI 30.0.1, JS SDK 17.4.x

**Decision.** Contracts build with `soroban-sdk` 30.0.0 for `wasm32v1-none` using Stellar CLI
30.0.1. TypeScript uses `@stellar/stellar-sdk` ^17.4.0 so it shares one copy with
`smart-account-kit` (which depends on `^17.4.0` directly).
**Why.** Protocol 30 "Bell" is live on testnet (activated 2026-11-03, ledger 5,540,313) and
mainnet (2026-11-23). The software-versions page lists CLI 30.0.1, Rust SDK 30.0.0 and JS SDK
v17.4.0 for the newest row. CLI 30.1.0 exists, but the spec pins 30.0.1 and nothing we need is
newer.
**Cost.** None found yet.

### 2026-12-19: Invoice reference for outside wallets is a muxed id, matched from SAC events

**Decision.** Every invoice gets a 64-bit id. Outside wallets pay the business's **muxed address**
carrying that id (an `M...` address for a G-account destination, a `W...` muxed contract address
for a C-account destination, which Protocol 30 / CAP-84 allows as the `to` of SAC `transfer`).
The watcher reads the token's SAC `transfer` events through Stellar RPC `getEvents`: the `to`
topic is the underlying address and the event data is `{ amount, to_muxed_id }` when a muxed
address was used. Classic payments also emit these events (CAP-67), so one watcher covers
classic and Soroban payers. Swipe's own checkout pays through the invoice registry contract,
which emits its own `paid` event carrying the invoice id.
**Why.** A memo can't reach a contract account and is easy for a payer to forget; a muxed address
carries the reference inside the address, so a wallet can't drop it. One event stream (SAC
`transfer`) covers both kinds of payer.
**Cost.** Some wallets may not yet accept `W...` addresses. If testing shows that, the business
gets a G receiving address for outside-wallet payments and `M...` addresses (decided in P3).

### 2026-12-19: Sponsored fees through OpenZeppelin Channels, with our own sponsor as fallback

**Decision.** Passkey accounts (contract accounts) never sign transaction envelopes; they only
sign Soroban auth entries. Submission sends `{ func, auth }` to OpenZeppelin Channels
(`https://channels.openzeppelin.com/testnet`, free key from `/testnet/gen`) via
`@openzeppelin/relayer-plugin-channels`. When no Channels key is configured or Channels fails,
the API's own sponsor G-account rebuilds the transaction as its source, re-simulates, signs and
submits.
**Why.** A plain fee-bump can't sponsor a contract account, because the inner transaction still
needs a G-account source signature. "Sponsor is the source, user signs auth" is the documented
route (developers.stellar.org fee-sponsorship guide). Channels is free on testnet and is what
`smart-account-kit` and x402 already use.
**Cost.** Channels must be called server-side (CORS), so all submission goes through our API.
The fallback sponsor needs testnet XLM (Friendbot).

### 2026-12-19: Smart accounts are OpenZeppelin stellar-accounts v0.8.0 via smart-account-kit 0.11

**Decision.** Use the already-deployed testnet set from `smart-account-kit` docs:
account WASM `c514d35e…`, WebAuthn verifier `CC7EKIHQ…OM3F`, Ed25519 verifier `CAAVTMCB…HKN4`,
spending-limit policy `CC3CEYQA…NYPA5`. Our own spend-policy contract adds only what those
don't give: payee allowlist and freeze (expiry uses the context rule's `valid_until`; the
per-period limit uses OZ's spending-limit policy if its semantics fit, else ours).
**Why.** Reuse audited-lineage primitives instead of reinventing them; spec asks for at most three
contracts. Staff, agent and card keys are Ed25519 external signers on scoped context rules.
**Cost.** The kit and the v0.8.0 artifacts are **not independently audited** (the kit says so).
README says so and the demo keeps balances small.

### 2026-12-19: Assets: Circle testnet USDC and EURC, issuers verified

**Decision.** USDC = `USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`, SAC
`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`. EURC =
`EURC:GB3Q6QDZYTHWT7E5PVS3W7FUT5GVAFC5KSZFFLPU25GO7VTC3NM2ZTVO`, SAC
`CCUUDM434BMZMYWYDITHFXHDMIVTGGD6T2I5UKNX5BSLXLW7HVR4MCGZ`. Issuers are from Circle's contract
address pages; SAC ids derived with `stellar contract id asset` (USDC's matches Circle's own
quickstart constant). The server checks asset **and** issuer (by SAC id) on every payment.
**Why.** Flags read from Horizon testnet: USDC issuer `auth_revocable: true`, `auth_required:
false`, `auth_clawback_enabled: false`; EURC issuer has none of those set. No clawback on either,
so a settled payment can't be pulled back by the issuer; USDC can freeze a trustline
(revocable), which we accept as the cost of using real USDC.
**Cost.** Testnet USDC comes from Circle's faucet (`faucet.circle.com`), which a script can't
call. The demo funds a business with a self-issued test dollar **only if** Circle USDC can't be
obtained automatically; if that happens it's labelled in the README.

### 2026-12-19: Agent payments: x402 via OZ facilitator, MPP via @stellar/mpp

**Decision.** `swipe.protect(route, price)` uses `@x402/stellar` (`exact` scheme, network
`stellar:testnet`) against the OZ facilitator `https://channels.openzeppelin.com/x402/testnet`.
`swipe pay <url>` is an x402 client that signs the SAC transfer auth entry with the agent key.
MPP `charge` via `@stellar/mpp` if time allows in P5.
**Why.** Both are documented for Stellar testnet with npm packages; x402 has a hosted facilitator.
**Cost.** The agent's spend is enforced on-chain only when the agent pays **from the business
smart account** under its policy rule, so the x402 client must produce a smart-account auth
entry, not a plain G-account one. Verify in P5 that the facilitator accepts that.

### 2026-12-19: Cross-chain: CCTP v2, Stellar domain 27, Base Sepolia domain 6

**Decision.** Money out to Base: `approve` + `deposit_for_burn` on TokenMessengerMinter
`CDNG7HXA…RTHP`, attestation from `iris-api-sandbox.circle.com`, `receiveMessage` on Base Sepolia.
Money in: `depositForBurnWithHook` with CctpForwarder `CA66Q2WF…4VSZ` as both mint recipient and
destination caller, then `mint_and_forward` on Stellar.
**Why.** Circle documents this exact path; direct-to-account minting on Stellar is not supported.
**Cost.** A wrong `destinationCaller` strands funds permanently; amounts lose the 7th decimal.
Tier 3, built last.

### 2026-12-19: SQLite + Drizzle, Hono API, Next.js web, pnpm workspace without Turbo

**Decision.** As the spec says; plain `pnpm -r` instead of Turbo.
**Why.** Fewer moving parts for judges. Zero-setup database.
**Cost.** No build caching; the repo is small enough not to need it.
