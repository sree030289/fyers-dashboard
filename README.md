Fyers Nifty dashboard — static `index.html` plus HTTP APIs at `/api/push` and `/api/state`. The engine POSTs state, recent events and a read-only Fyers account snapshot (funds, positions, tradebook, orders; refreshed every 60 s on the VM, no token ever leaves the VM) to `/api/push` (`Authorization: Bearer <PUSH_TOKEN>`); the page polls `/api/state`.

## Firebase deploy

Target project: `fyers-nifty-desk` (`https://fyers-nifty-desk.web.app`) on the Blaze plan. Hosting serves `index.html` from `public/` (copied from the repo root on deploy), rewrites `/api/push` and `/api/state` to 2nd gen Cloud Functions, and stores the latest snapshot in Cloud Firestore (`desk/paper-desk-state-v1`). Direct client access to Firestore is denied.

Enable Blaze billing on `fyers-nifty-desk`, then from the repo root:

```bash
npx -y firebase-tools@latest login
npx -y firebase-tools@latest use fyers-nifty-desk
npx -y firebase-tools@latest functions:secrets:set PUSH_TOKEN
npx -y firebase-tools@latest deploy
```

`PUSH_TOKEN` is read from the Functions v2 secret in production, with a `PUSH_TOKEN` environment variable fallback for local testing. After deploy, point the engine at `https://fyers-nifty-desk.web.app/api/push`.
