# Facebook cover pilot

This pilot swaps the cover of one authorized Facebook test Page for a UTC time window.
It uses a dedicated worker queue on the existing Temporal service.
A Page can carry one open pilot run at a time.

## Setup

Use Node 22 and install the workspace with pnpm.

```sh
pnpm install --frozen-lockfile
pnpm run build:orchestrator
```

Use a test Page with a regular cover and a second distinct photo already owned by that Page.
Use stable photo IDs, since unpublished uploads can expire before the pilot ends.
Use Meta Page authorization that allows reading both photos and changing the Page cover.
Store secrets in the credential control plane and inject them into the worker environment.

| Variable | Value |
|---|---|
| `FACEBOOK_COVER_PILOT_PAGE_ID` | Numeric ID of the authorized test Page |
| `FACEBOOK_COVER_PILOT_PAGE_TOKEN` | Access token scoped to that Page |
| `FACEBOOK_COVER_PILOT_APP_SECRET` | Optional secret for apps that require app secret proof |
| `TEMPORAL_ADDRESS` | Temporal endpoint, default `localhost:7233` |
| `TEMPORAL_NAMESPACE` | Temporal namespace, default `default` |
| `TEMPORAL_TLS` | Set to `true` to enable TLS without an API key |
| `TEMPORAL_API_KEY` | Optional Temporal API key |

## Live cover copy behavior

On November 26, 2026, Meta returned success for a live cover change and assigned a new Photo ID to the cover.
The live cover and selected photo returned byte-identical images at 2,031 by 774 pixels.
The workflow currently checks the Photo ID during apply and restore.
Add verification of the Page-owned image before using a timed run on a Page that returns cover copies.

## Run a pilot

Preflight reads Graph v27 and prints the Page name, regular cover ID, and temporary cover ID.
Confirm that its Page name and ID match the test Page before scheduling.

```sh
pnpm --filter postiz-orchestrator cover-pilot preflight COVER_PHOTO_ID
pnpm --filter postiz-orchestrator cover-pilot worker
```

Keep the worker running and submit the campaign in another shell with the same configuration.
Replace the example UTC values with the intended test window.

```sh
pnpm --filter postiz-orchestrator cover-pilot schedule COVER_PHOTO_ID 2026-12-31T18:00:00Z 2027-01-02T18:00:00Z
pnpm --filter postiz-orchestrator cover-pilot status
```

Save the run ID returned by schedule.
Use it to request an early restore.
The worker waits for any cover update already in flight before it restores the cover.

```sh
pnpm --filter postiz-orchestrator cover-pilot stop RUN_ID
```

The worker captures the regular cover just before applying the theme.
It checks the current cover and the available crop values before writing.
The worker restores only while the cover still matches the observed temporary cover.
If Meta's response was lost, the worker compares the current cover with the requested photo and centered crop.
It makes a final read after a short wait before reporting an unconfirmed apply.
A concurrent Meta edit can arrive between the worker's final read and its cover update.

Check `status` for the current phase and the saved baseline.
A completed result with `restored` confirms the returned photo ID and any known starting offsets.
`restored-photo-crop-differs` means the photo returned and the public crop needs review.
`cover-changed` preserves a detected intervening edit.
`apply-not-attempted` means the final pre-write check failed and no cover update was sent.
`apply-unconfirmed` means the worker could not confirm whether Meta applied the temporary cover.
For an unconfirmed outcome or failed restore, compare the Page to the saved baseline before using the native Page editor to recover it.

Start with a short window and check the test Page's public cover and feed after both swaps.
Use a window longer than 24 hours to confirm the temporary cover stays visible for a multi-day campaign.
The pilot asks Meta to suppress feed stories and notifications.
Confirm their actual behavior on the test Page.

## Integration verification

Use the Temporal CLI to start an isolated loopback server and the Node test runner to exercise the compiled pilot.
The test server uses the dedicated `postiz-cover-pilot` namespace.
The test redirects Graph requests to a local HTTP fixture and supplies simulated credentials.

```sh
temporal server start-dev --ip 127.0.0.1 --port 17233 --headless --namespace postiz-cover-pilot
TEMPORAL_ADDRESS=127.0.0.1:17233 TEMPORAL_NAMESPACE=postiz-cover-pilot node --test apps/orchestrator/test/facebook-cover-pilot.integration.cjs
```
