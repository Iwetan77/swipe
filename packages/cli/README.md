# Swipe command line

Run a shop, or spend with a key, from a terminal. In a clone of this repo, after `pnpm install`:

```bash
export SWIPE_API_URL=https://justswipe.vercel.app
```

**As the shop**, with its secret key:

```bash
export SWIPE_API_KEY=sk_...
pnpm swipe charge 4.50 --for "Two meat pies" --wait   # a QR code, then PAID and the transaction
pnpm swipe link "Logo design" --amount 350
pnpm swipe invoice --to "Kola Foods" --due 2027-01-15 --line "Bread, 6, 0.50"
pnpm swipe payout staff.csv                           # drafts it; the owner signs in the dashboard
pnpm swipe today
```

**As staff or an agent**, with a key the owner made in the dashboard:

```bash
export SWIPE_KEY=S...
pnpm swipe key                                        # whose account this is
pnpm swipe pay https://api.example.com/report --max 0.10
```

`pnpm swipe help` lists everything, and `--json` on a shop command gives the API's own answer.

- [src/business.ts](src/business.ts): the shop's commands
- [src/pay.ts](src/pay.ts): paying for a URL over x402 or MPP, inside the key's limits
