# Hosting Swipe

Two pieces, on two free plans:

| Piece               | Where                                       | Why there                                                                                |
| ------------------- | ------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Web app             | Vercel                                      | It is a plain Next.js app                                                                |
| API and its watcher | Render                                      | It has to run all the time: it follows the chain to see payments, and sends the webhooks |
| The database's copy | Any S3-compatible bucket, e.g. Backblaze B2 | Render's free plan wipes the disk at every restart                                       |

The API is one process with one SQLite file. Litestream copies each change to the bucket within
seconds, and the start script brings the database back before the API runs. If the bucket can't be
read, the server refuses to start rather than run empty. `pnpm host:rehearse` shows all of that on
your machine: a power cut, a normal restart and an unreachable bucket, with the disk wiped each time.

The API is also a plain container (`Dockerfile`), so any 64-bit Intel or AMD host that runs one will do. Give it a lasting
disk with `DATA_DIR`, or a bucket. CI builds it, runs it, replaces it and checks the data is still there.

## Pick the web address first

A passkey belongs to the address it was made on. If the web app's address changes later, every
business and customer account made before is out of reach. So choose it once. `WEB_URL` names it, and
visitors who arrive on any other address of the same site are sent there.

## One address for everything

The web app answers for the API on its own address: `/v1`, `/x402` and `/health` go to the API behind
it. The SDK, the CLI, agents, payment links and Daya's webhook all use the web address, and nothing
shown to anyone names the server the API runs on. Only Vercel's settings know it, in `API_URL`.

## Steps

`ADDRESS` below is the web address you picked, e.g. `https://justswipe.vercel.app`.

1. **Secrets.** `pnpm host:secrets` prints `SWIPE_SPONSOR_SECRET` and `PROXY_SECRET`. Use these, not
   the ones in your `.env`.
2. **Bucket.** At Backblaze: make a private B2 bucket, then an application key that can read and write
   only that bucket. Note the key's id, the key, and the bucket's endpoint
   (`https://s3.<region>.backblazeb2.com`). It will hold the whole database, including the key Swipe
   uses to issue invoices for each business, so it must stay private.
3. **API.** In Render: New, Blueprint, this repo. It reads [render.yaml](../render.yaml) and asks for:

   | Value                                                             | What to put                      |
   | ----------------------------------------------------------------- | -------------------------------- |
   | `SWIPE_SPONSOR_SECRET`, `PROXY_SECRET`                            | from step 1                      |
   | `SWIPE_HELPERS` (optional)                                        | payments sent at once (4)        |
   | `WEB_URL`                                                         | `ADDRESS`                        |
   | `KEEP_AWAKE_URL`                                                  | the service's own Render address |
   | `BACKUP_ENDPOINT`, `BACKUP_BUCKET`, `BACKUP_KEY_ID`, `BACKUP_KEY` | from step 2                      |

   Without the `BACKUP_` values the server runs, but forgets everything when it restarts, and says so
   in its log.
4. **Web app.** In Vercel: import this repo with `apps/web` as the root directory, name the project
   after your address, and set for Production: `WEB_URL` (`ADDRESS`), `API_URL` (the Render address)
   and `PROXY_SECRET` (the same value as in step 3).
5. **Check.** `pnpm host:check ADDRESS` takes a real payment through the live site, one with a practice
   coin, and sends half of the first back.

To use the live site from a terminal: `export SWIPE_API_URL=ADDRESS`.

## What to know

- **Sleep.** Render's free plan puts a server to sleep after 15 quiet minutes. With `KEEP_AWAKE_URL`
  set to the API's own address, it asks for its own health every ten minutes. One server awake all
  month fits the plan's 750 hours a month; two do not, so another free service on the same
  Render account has to be suspended. If it does sleep or restart, the watcher picks up from
  the last ledger it read, so a payment made meanwhile is still matched.
- **Deploys.** Render starts the new server before it stops the old one, so for a moment two are
  running and what the old one writes last can be lost. Deploys are by hand for that reason.
- **The bucket's daily limits.** Backblaze's free plan allows 2,500 downloads and 2,500 listings a
  day, reset at midnight GMT. Past either, the running server carries on, but a restarted one can't
  fetch its database and won't start. Two things keep it inside: `scripts/host/litestream.yml` tidies
  the bucket slowly, and the API writes down its place on each chain every 15 minutes rather than
  every few seconds, since each write is one more file to download and merge. "Cap exceeded" in the
  log means a limit was reached: don't deploy or restart until the reset.
- **Limits.** Test dollars go to at most 300 new accounts a day (`FAUCET_PER_DAY`). Rate limits count
  the visitor, using the address Vercel saw, which the API believes only with `PROXY_SECRET`.
- **Webhooks** are sent only to public addresses, never to the server's own network.
- **Testnet only.** Nothing here makes mainnet ready: see the README.
