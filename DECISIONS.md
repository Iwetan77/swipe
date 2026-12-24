# Decisions

One entry per choice that could reasonably have gone the other way. Newest first.
Format: **decision**, why, cost.

---

### 2026-12-24: Top-ups go through Swipe's own account and the payout contract

**Decision.** Coins from other chains go through NEAR Intents into Swipe's Stellar account, and Swipe
credits the person's account with a one-line batch on the payout contract, numbered from the top-up's id.
**Why.** NEAR Intents pays out only to classic Stellar accounts, and a Swipe account is a contract. A
plain transfer can't be retried safely; the payout contract runs each batch number once, so a crash
between paying and writing it down can't pay twice.
**Cost.** Swipe holds the money for a few seconds in between. A failed swap is refunded to Swipe's NEAR
Intents account, and has to be sent on by hand.

### 2026-12-23: A naira payment is settled from Swipe's own dollars, through the registry

**Decision.** The customer sends naira to a one-time bank account at Daya. When it is final, Swipe
pays the charge in USDC from its own Stellar balance by calling the invoice registry's `pay`, like
any customer. Daya's USDC goes to Swipe, not to the business.
**Why.** Daya doesn't send to Stellar, so waiting for its dollars to cross chains would keep a
customer standing at the counter. Paying through the registry makes it safe to retry: an invoice can
be paid once, so a crash between paying and writing it down can't pay twice.
**Cost.** Swipe has to hold a float of USDC and refill it from what Daya pays out, which is by hand
for now. If the charge was paid another way first, the naira has to be sent back.

### 2026-12-21: Swipe runs its own x402 facilitator (supersedes the 12-19 choice of OZ's)

**Decision.** The API serves `/x402/facilitator/{supported,verify,settle}` with
`@x402/stellar`'s `exact` facilitator, signing and paying fees with Swipe's sponsor key.
`swipe.protect` points merchants at it; `swipe pay` signs as the business smart account with an
agent key, so the account's spend policy decides on-chain.
**Why.** It runs wherever the API runs, at no cost, so anyone who clones the repo can see an
agent pay without an outside service. It sponsors only payments to a Swipe business's account,
in USDC or EURC, so it can't be used as a free relay for anyone's traffic. It is the same open
code a hosted facilitator runs.
**Cost.** Swipe pays the fee for every agent payment. A smart account's payment runs its auth
check and the policy, and a merchant's first payment also pays rent for its new USDC balance:
measured on testnet at 0.33 XLM, far above the library's default ceiling (0.005 XLM).
`X402_MAX_FEE_STROOPS` sets Swipe's ceiling (default 1 XLM).

### 2026-12-21: An expired key is recognised by the account's own refusal

**Decision.** When a key's rule has passed its `valid_until`, the account refuses in its auth
check with error 3002: no rule covers the call. Swipe reports that as "key has expired or does
not cover this payment". The control gate shows the rule's end ledger has passed as well.
**Why.** That is what testnet does: probing an expired card key's rule gave 3002, not
`PastValidUntil` (3005). 3005 is only raised when a rule is added with a past end.
**Cost.** 3002 also means "this key isn't for this token", so the wording admits both. The
dashboard knows the key's end date and says which.

### 2026-12-21: Swipe's spend policy does the per-period limit itself

**Decision.** One policy contract per key holds the limit, cap, allowlist, approval threshold,
approvals and both freezes. OpenZeppelin's spending-limit policy isn't attached.
**Why.** An approved payment must skip the limit but still count towards it, and the cap must
beat an approval. Those rules only work if the limit lives in the same contract as the
approvals. One policy also means one install per key and one place to read a key's state. Our
periods are fixed and back to back (one number to store) instead of OpenZeppelin's rolling
history, which caps at 815 payments per period.
**Cost.** We don't reuse OpenZeppelin's limit code. Ours is covered by unit tests and by the
testnet gate.

### 2026-12-21: Owner approvals are on-chain, for one exact payment

**Decision.** Above a key's threshold, the owner approves "this payee, this amount, once" with
their passkey (`approve`), and the key then makes that payment itself. Approvals expire and at
most ten can wait at once.
**Why.** The payment still comes from the key and lands in its spend history, so the record of
what each key spent stays whole. An approval can't be reused for a different amount or payee.
**Cost.** Two transactions for a big payment (approve, then pay) instead of one.

### 2026-12-21: The spend policy carries copies of OpenZeppelin's account types

**Decision.** `ContextRule`, `ContextRuleType` and `Signer` are declared in the contract with the
same fields and variants as stellar-accounts v0.8.
**Why.** stellar-accounts 0.8.0 is built on soroban-sdk 28; we're on 30, and types from two SDK
versions can't mix. Values are encoded by name on-chain, so the copies decode what the account
sends; the testnet gate proves it end to end.
**Cost.** If OpenZeppelin changes those types, our copies must change too.

### 2026-12-21: Refusals are proved with real failed transactions

**Decision.** The control gate has a key sign a payment while it is allowed, then changes the
situation (freeze, payee removed, the key expires, the limit used up) and submits the signed
payment. The ledger records the failure, and the hash goes in `DEPLOYMENTS.json`.
**Why.** A refused simulation only shows what a node predicted. A failed transaction shows the
chain itself refused, which anyone can check on an explorer.
**Cost.** Failed transactions still pay a fee (testnet XLM, from a throwaway fee payer).

### 2026-12-20: "Charge", not "till"; a summary endpoint; cancel closes the invoice on-chain

**Decision.** The merchant screen is `/charge`. `GET /v1/summary?tz=` returns today's total,
24 hours, 14 days and open charges in the business's time zone, so the dashboard doesn't page
through every intent. `POST /v1/payment_intents/:id/cancel` calls the registry's `cancel` with
the business's scoped invoicing key before marking the charge cancelled.
**Why.** Plain words for the screen; one cheap call for the Today view; and a cancelled charge
must not be payable from a link someone already has.
**Cost.** Cancel waits for a ledger. Money sent to a cancelled charge's address anyway is
recorded and shown as money to send back, never as paid.

### 2026-12-20: The swipe starts the payment on release

**Decision.** Letting go past the line (or a quick flick) starts the payment at once; the
spring that carries the thumb home is only the picture.
**Why.** Pages in the background, and slow phones, get few animation frames: a payment that
waited for the spring to settle sometimes never started (the web gate caught it).
**Cost.** None we know of.

### 2026-12-20: The web app builds with webpack, not Turbopack

**Decision.** `next dev --webpack` and `next build --webpack`, with `resolve.extensionAlias`
mapping `.js` imports to `.ts`.
**Why.** The shared packages are TypeScript written for Node, so their imports end in `.js`.
Turbopack in Next 16.5 can't resolve those to `.ts` sources; webpack can.
**Cost.** Slower dev builds.

### 2026-12-20: A relay with an allowlist instead of an open fee sponsor

**Decision.** `POST /v1/relay` sponsors exactly two kinds of call from the browser: deploying a
contract that runs the passkey-account wasm, and `add_context_rule` on an account authorized by
that account alone (its wasm checked on-chain). Checkout payments go through their own endpoint,
which only sponsors `pay` for that invoice. Per-IP rate limits, in memory.
**Why.** Browser accounts need fees paid, but an open relay would let anyone spend the sponsor's
XLM on arbitrary transactions.
**Cost.** Each new kind of sponsored call needs a code change.

### 2026-12-20: Test dollars from a testnet faucet

**Decision.** On testnet, a new payer's passkey account gets 5 test USDC once (`POST /v1/faucet`),
sent from the sponsor, which buys more on the testnet DEX when low. Disabled on mainnet.
**Why.** A brand-new account holds nothing, so a judge could not try a payment otherwise.
**Cost.** Payments above 5 USDC from a new account fail with "not enough dollars".

### 2026-12-20: The owner's secret key lives in an httpOnly cookie

**Decision.** The web server proxies `/api/swipe/*` to the API and adds the key from an httpOnly
cookie set at sign-up. Page scripts never see it.
**Why.** The Charge screen and dashboard need business-only endpoints; a key in `localStorage` would be
readable by any script on the page.
**Cost.** The web app needs its own server (no static export).

### 2026-12-19: Swipe issues invoices with a key that can't move money

**Decision.** Each business gets an Ed25519 "invoicing key" generated by the API. The owner adds
it to their smart account (one passkey approval) as the only signer of a context rule scoped to
`CallContract(invoice registry)`. The API signs `create` and `cancel` with it; the owner is not
prompted per invoice. Activation is proved by a signed dry run the chain must accept.
**Why.** The registry needs the business's authorization to create an invoice, and the Charge screen can't
ask for a passkey per sale. On testnet the same key is refused when it tries a USDC transfer
(`Error(Auth, InvalidAction)`), so a leaked key can create junk invoices but not take money.
**Cost.** The API stores the key (local SQLite). The owner can remove the rule at any time.

### 2026-12-19: Exactly-once settlement in one synchronous SQLite transaction

**Decision.** The watcher turns registry `invoice_paid` events and SAC `transfer` events that
carry a numeric `to_muxed_id` into one payment shape, and settles each inside a single
`node:sqlite` transaction keyed by the RPC event id. An intent moves to `paid` only from
`requires_payment`, and its webhook row is queued in the same transaction. Events it can't read
(e.g. a classic payment whose memo is text) are skipped, never allowed to stall the loop.
**Why.** `node:sqlite` is synchronous, so nothing interleaves; a crash replays a page safely.
Stellar ledgers are final once closed (no reorgs) and RPC serves only closed ledgers, so every
event RPC returns is final. A payment by plain transfer closes the registry invoice, so the two
paths can't both settle it.
**Cost.** One API process per database file.

### 2026-12-19: Built-in node:sqlite through Drizzle's proxy adapter; Hono 4

**Decision.** No native SQLite module: Node's built-in `node:sqlite` wrapped by
`drizzle-orm/sqlite-proxy`. Hono 4.13, not 5.0 (released weeks ago). Requires Node 22.13+.
**Why.** Judges clone and run: nothing to compile. Hono 4's API is stable and well known.
**Cost.** A hand-written SQL migration instead of drizzle-kit.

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

### 2026-12-22: Follow Solana through Circle's account for Stellar

**Decision.** Swipe finds Solana burns by reading the transactions that touch
`7rFyL6KP…3bQF`, the account Circle's program keeps for Stellar, and parses the burn instruction.
**Why.** Every burn to Stellar has to pass that account, so the public RPC's rate limit is enough,
and no Solana library is needed.
**Cost.** The address belongs to Circle's current program; a new program version means a new one.

### 2026-12-19: SQLite + Drizzle, Hono API, Next.js web, pnpm workspace without Turbo

**Decision.** As the spec says; plain `pnpm -r` instead of Turbo.
**Why.** Fewer moving parts for judges. Zero-setup database.
**Cost.** No build caching; the repo is small enough not to need it.

### 2026-12-24: Helper accounts, so people don't wait for each other

**Decision.** Swipe opens a few helper accounts from its own (`SWIPE_HELPERS`, 4 by default) and
spreads the transactions it sends between them. Swipe's account pays every fee with a fee bump.
Work on any one account takes turns.
**Why.** Stellar takes one transaction per account per ledger, so two shops charging in the same
five seconds used to collide and one failed.
**Cost.** Each helper keeps 1 XLM.

### 2026-12-24: Checkout opens in a window over the app, not in a frame

**Decision.** `swipe.js` opens checkout in a small window. Where no window can open, the page goes
to checkout and comes back to `success_url`.
**Why.** A customer's account is a passkey, tied to Swipe's own address. Browsers wall off that
storage inside another site's frame, so a returning customer would look new and might leave money
behind in the first account. In a window they also see Swipe's real address before using their face.
**Cost.** A window looks less built in than a frame would.

### 2026-12-24: Each app has a key of its own

**Decision.** A business's first key signs its browser in. Apps get their own keys, which take
payments but can't make, list or end keys, or change the business or its webhook address.
**Why.** An app's key sits on a server that others may run. If it leaks, ending it costs one app,
and whoever had it can't quietly point the webhooks elsewhere.
**Cost.** One more table, and one more lookup for a call made with an app's key.
