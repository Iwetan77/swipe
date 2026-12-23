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

The API is also a plain container (`Dockerfile`), so any host that runs one will do. Give it a lasting
disk with `DATA_DIR`, or a bucket. CI builds it, runs it, replaces it and checks the data is still there.

## Pick the web address first

A passkey belongs to the address it was made on. If the web app's address changes later, every
business and customer account made before is out of reach. So choose it once. `WEB_URL` names it, and
visitors who arrive on any other address of the same site are sent there.

## Steps

1. **Secrets.** `pnpm host:secrets` prints `SWIPE_SPONSOR_SECRET` and `PROXY_SECRET`. Use these, not
   the ones in your `.env`.
2. **Bucket.** Make a private bucket, and a key that can read and write only that bucket. Note its
   endpoint (for B2, `https://s3.<region>.backblazeb2.com`). It will hold the whole database,
   including the key Swipe uses to issue invoices for each business, so it must stay private.
3. **API.** In Render: New, Blueprint, this repo. It reads [render.yaml](../render.yaml) and asks for
   the values. Leave the four `BACKUP_` values empty to run without a copy: the server then forgets
   everything when it restarts, and says so in its log.
4. **Web app.** In Vercel: import this repo with `apps/web` as the root directory, and set
   `WEB_URL`, `API_URL` (the Render address) and `PROXY_SECRET` (the same value) for Production.
5. **Check.** `https://<api>/health` should say `"watching":true`. Then
   `pnpm host:check https://<web> https://<api>` takes a real testnet payment through the live site.

## What to know

- **Sleep.** Render's free plan puts a server to sleep after 15 quiet minutes. With `KEEP_AWAKE_URL`
  set to the API's own address, it asks for its own health every ten minutes. One server awake all
  month fits the plan's 750 hours; two do not. If it does sleep or restart, the watcher picks up from
  the last ledger it read, so a payment made meanwhile is still matched.
- **Deploys.** Render starts the new server before it stops the old one, so for a moment two are
  running and what the old one writes last can be lost. Deploys are by hand for that reason.
- **Limits.** Test dollars go to at most 300 new accounts a day (`FAUCET_PER_DAY`). Rate limits count
  the visitor, using the address Vercel saw, which the API believes only with `PROXY_SECRET`.
- **Webhooks** are sent only to public addresses, never to the server's own network.
- **Testnet only.** Nothing here makes mainnet ready: see the README.
