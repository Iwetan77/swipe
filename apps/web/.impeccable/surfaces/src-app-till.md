---

version: 1
slug: "src-app-till"
primary_target: "src/app/till"
related_targets: ["src/app/pay","src/app/dashboard"]
---

# Swipe web: till, checkout, dashboard

Scope: Phase 4 web app. Mode: Operate (till, checkout, dashboard). Landing page later is Persuade.
Audience: owner at the counter (primary), payers new to crypto and payers with Stellar wallets.
Task: owner charges an amount; payer pays by swipe (passkey) or from their own wallet; the till
flips to Paid from the chain; dashboard shows the live tape.
Memorable moment: the till's foil scrapes away to read PAID the instant the chain settles.

## Direction contract

THESIS: Every payment is a recharge card in your hand: a denomination you can read across a
counter, a serial that proves it, and a silver panel the swipe scrapes away. Refuses the white
checkout card with a purple button and the gray admin table.

OWN-WORLD: Deep card blue #1E2B78 shell, card-stock #F7F4EC faces, foil silver #C9CCD3 with a
directional sheen, signal red #E4352B denomination tab and perforation tick; cool ground #ECEEF3
on desktop. Archivo variable: condensed heavy for denominations, normal width for UI; serials in a
small mono. Cards with perforated top edges, square-ish 10px corners, no outlines, flat fills.

STORY: The owner sees the amount and knows exactly what the customer must do; the payer sees one
card and one swipe; both see the same serial. Paid is revealed, never claimed early.

FIRST VIEWPORT: Till (390): blue field, keypad first; after Charge, one card fills the width: red
tab "USDC", amount at 96px condensed, serial + reference below, QR and link, a foil panel reading
"Waiting for payment" that scrapes off to PAID + tx link. Checkout (390): the same card, payee name
above, swipe track in foil at the thumb zone, "Pay from a Stellar wallet" as the second option.
Dashboard (1440): blue top bar, left column today's total as a stack of cards, right a live tape
table; new paid rows arrive with a foil wipe.

FORM: pick card (my top grounded candidate, not the dealt one; user chose it). seed:acecdb4bad0b2e5b
Signature move: the foil scrape, driven by the swipe position and by settlement.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
