# MCA web purchase measurement

This deployment overlays the current Academy app on its Docker host. It uses the existing Stripe checkout, signed webhook, Supabase authentication and order table. It adds one service-role-only read function. No new environment variables, Stripe products, entitlement changes or Google Play events.

## Operator steps

From a pinned checkout of this repository, in the existing Academy server admin session, run `python3 deployments/ads/release.py check`. The same checks run before `python3 deployments/ads/release.py apply`. The check runs the SQL inside a transaction ending in rollback. Apply builds a new app copy, checks the environment and tests public pages and unauthenticated receipt rejection. If these post-switch checks fail, the previous Compose service is restored. To restore it manually while this exact release is active, run `python3 deployments/ads/release.py rollback`. The additive RPC remains private after a rollback.

The installer stops on unknown source layouts or an existing Google tag or consent manager. Integrate with that mechanism before continuing. Do not copy the repository root over the deployed application.

## Verification

Use Node 24 and PGlite for local tests. In a disposable copy of the active source with the checkout migration and tests, run the install function in install.py against the copy. Copy receipt.sql and mca-ads.test.mjs into its tests directory. Run `node --test tests/mca-{ads,checkout,checkout-db,webhook}.test.mjs`. Stripe, browser tags and API calls are simulated.

In a fresh web profile check refusal before enabling measurement. There should be no Ads script on refusal. On acceptance inspect the Google tag on the public landing page with Tag Assistant. Visiting a return URL by hand, cancelling or activating a promotion must not fire a purchase. Inspect the next genuine consenting purchase for a single conversion using the order UUID, total in euros and the purchase destination. Never inject fictitious sales into the live Ads account.

## Scope

Consent lasts up to 180 days in that browser. Public course, catalog and landing pages offer a settings button. Analytics and ad personalization stay denied. A consented web checkout stores its order UUID locally for at most seven days of eligibility. When a signed-in buyer returns to a public page, the server verifies the order owner, paid webhook state and Stripe session before releasing the conversion amount. The browser retries while payment settles and can resume on a later visit. The order UUID also provides the Google Ads transaction ID for deduplication.

A buyer who declines, uses a blocker, clears storage, or never returns in that browser may be absent from Ads reports. The completed orders in MCA and Stripe remain the sales records. Campaign goals and budgets are managed separately in Google Ads.

The two production origins are restricted to HTTPS on markacentrumacademy.eu and www.markacentrumacademy.eu. A newly created Stripe session returns to its initiating origin so that authentication, consent and the pending order remain in the same browser storage. Staging keeps its configured origin.
