# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Primary: the owner at the counter.** A small business owner in Nigeria or elsewhere in
  Africa, phone in hand at a shop counter or market stall. They type an amount, turn the phone (or
  a QR) toward the customer, and watch the money land. Often one-handed, often in bright daylight,
  often on a mid-range Android phone and a patchy connection. The dashboard is their second,
  desk-side view: what came in today, which payment matches which sale.
- **Payers, two kinds, both first-class.** A customer who has never used crypto (makes a passkey
  with fingerprint or face, then swipes to pay) and a customer who already holds USDC in a Stellar
  wallet (pays the invoice's address from their own wallet). Checkout must feel friendly to both.
- **Secondary: developers** integrating Swipe's API and SDK; the pages show what the API does.

## Product Purpose

A business account on Stellar: get paid in dollars, decide who and what can spend them, move money
out. Phase 4 surfaces: hosted checkout, phone Charge screen, merchant dashboard with a live payment tape.
Success: a stranger pays a real testnet invoice in seconds and the owner sees it settle without
refreshing.

## Positioning

"Just swipe it." Payment is a gesture, not a form: nobody needs XLM, a seed phrase or a card
machine. Every network fee is sponsored. "Paid" comes only from the chain, matched exactly once.

## Operating Context

- Charge screen: owner's phone, held at the counter; customer scans a QR or opens a link on their own phone.
- Checkout: customer's phone, opened from a QR or link; passkey prompt from the OS.
- Dashboard: laptop or desktop; live tape of payments with explorer links.
- Hackathon demo: two phones (or a phone and a laptop) side by side, filmed.

## Capabilities and Constraints

- Money is USDC (and EURC) in integer base units, 7 decimals; display in dollars with tabular
  figures.
- Testnet by default (`STELLAR_NETWORK` switch exists); the smart-account kits are not publicly
  audited, so value is kept small and the UI must not overstate safety.
- Payment states: requires_payment, paid, expired, cancelled. A wrong-amount transfer is recorded
  but does not mark the intent paid.
- Pay paths: passkey smart account with sponsored fees (live); plain transfer from any Stellar
  wallet to the invoice's muxed address (live).
- Next.js app router, plain CSS, talking to the Hono API (REST + SSE `/v1/events`).

## Brand Commitments

- Name: Swipe. Motto: "Just swipe it." The brand is the swipe gesture.
- Plain copy, no crypto jargon on the payer's path.

## Evidence on Hand

Real testnet transactions in `DEPLOYMENTS.json` (sponsored passkey payment, plain transfer
settlement). No customers, testimonials, volumes or prices exist; none may be invented.

## Product Principles

1. The Charge screen is the product: the moment it flips to Paid is the proof.
2. The chain decides. The UI never shows Paid before the watcher does.
3. Nobody needs to know what a blockchain is to pay, and nobody who does is slowed down.
4. Honest status: anything simulated or testnet is labelled where a person could be misled.

## Accessibility & Inclusion

WCAG AA contrast, readable in daylight, large touch targets for one-handed use, full keyboard path
for the swipe (a button alternative), prefers-reduced-motion honored.
