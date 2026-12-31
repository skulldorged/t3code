# T3 Connect Relay

The [relay](../../docs/internals/06_t3-connect.md) brokers access and delivers notifications.
Regular API and WebSocket traffic goes through the tunnel to the host. Check the
[authorization boundaries](../../docs/internals/04_environment-auth.md) before changing
credentials. Change the [database schema](src/persistence/schema.ts) and migrations together.

## Working Locally

After `vp i` at the repository root, run `vp test run` in `infra/relay` or focus on one story:

```sh
vp test run stories/AuthAndLinking.story.ts
```

Story suites (`stories/*.story.ts`) boot the real relay runtime (`src/runtime.ts`) via
`testkit/story/Story.ts` against migrated in-memory Postgres (`PGlite`) and real SQLite
`HookInboxStore`, faking only external boundaries (`IdentityProvider`, Cloudflare,
APNs/FCM/T3 Chat/Axiom HTTP).

To run the opt-in live E2E suite against a real deployed personal/preview stage (Cloudflare +
PlanetScale + Clerk, hard-guarded against `prod`):

```sh
RELAY_LIVE_URL=https://relay-dev-$USER.<your-zone> CLERK_SECRET_KEY=sk_test_... \
  vp run --filter t3code-relay test:live
```

Pass `RELAY_LIVE_CLERK_USER_ID` (required when `CLERK_SECRET_KEY` is a `sk_live_*` key, so live
Clerk never receives ephemeral user create/delete webhooks) or `RELAY_LIVE_CLERK_TOKEN`. With a
`sk_test_*` key, omitting both mints and deletes an ephemeral Clerk user. Set `RELAY_LIVE_DEPLOY=1`
(with Alchemy stage env configured) to run a full Alchemy deploy → verify → destroy cycle
(`NO_DESTROY=1` keeps the stage for debugging).

Use your own user, never the one the deploy workflow uses: a tunnel your run leaves behind counts
against that user's limit and can block deploys. Local runs all link the same environment, so run one
at a time per user and stage.

## Deployment

### Self-hosted sign-in

The fork can use an existing OpenID Connect provider instead of Clerk. Set
`T3CODE_CONNECT_AUTH_MODE=self-hosted` when building the server, desktop, web,
and mobile clients, together with `T3CODE_RELAY_URL`.

On the relay, enable `RELAY_SELF_HOSTED_AUTH_ENABLED` and configure
`RELAY_OIDC_ISSUER`, `RELAY_OIDC_CLIENT_ID`, and optionally
`RELAY_OIDC_CLIENT_SECRET`. Register the relay's `/auth/callback` URL with the
identity provider. `RELAY_OIDC_ALLOWED_SUBJECT` selects the provider's exact
account subject; `RELAY_SELF_HOSTED_ACCOUNT_ID` is the existing Connect account
ID to retain when migrating. Email is display information, not an identity map.

`RELAY_AUTH_REDIRECT_URIS` is a JSON array of allowed browser and mobile callback
URLs. Browser callbacks use `/auth/connect/callback` on the hosted app origin;
mobile callbacks use `connect-auth/callback` with the build's registered scheme.
Desktop sign-in uses a PKCE-protected loopback callback. Headless CLI sign-in
uses the relay's device-authorization page.

Apply the Postgres migrations before deploying. Device sessions renew for
`RELAY_AUTH_SESSION_DAYS` (180 by default); access credentials expire after five
minutes. Browsers keep refresh credentials in an HttpOnly cookie, desktop uses
OS-encrypted storage, and mobile uses SecureStore. Account controls list and
revoke device sessions. Clerk remains available to older clients during migration.
The CLI exchanges existing Clerk credentials for renewable self-hosted sessions
on first use, preserving headless environment links across the update. Keep the
Clerk configuration available until those installations have migrated.

The relay deploys with the Alchemy CLI (`vp run --filter t3code-relay deploy` is `alchemy deploy`
in this directory):

```sh
vp run --filter t3code-relay deploy
```

The stack provisions the Cloudflare Worker and queues, managed endpoint resources, database
connectivity, and relay tracing resources. Copy [`infra/relay/.env.example`](./.env.example) to
`infra/relay/.env` and fill in the deployment-specific values before deploying. Alchemy loads that
file from the relay directory. Runtime secrets include Clerk, APNs, and optional FCM credentials. Set
`APNS_ENABLED=false` for an Android-only development deployment without Apple credentials. Production adopts
the configured API and tunnel DNS zones as retained Cloudflare resources. Personal stages reference
the production-owned zones.

Secrets in the stack's Alchemy state are sealed with the KMS key from
[`infra/state-key`](../state-key/README.md), so deploying or reading them needs AWS credentials
allowed to use it: your AWS SSO session locally, and in CI the role named by each GitHub
environment's `ALCHEMY_STATE_ROLE_ARN` variable.

The `prod` Alchemy stage owns the retained PlanetScale database and is the shared hosted relay for
stable and nightly clients. Every other stage references that database and provisions an isolated
PlanetScale branch and runtime role for local development, so deploy `prod` before creating
developer stages:

```sh
vp run --filter t3code-relay deploy -- --stage prod
vp run --filter t3code-relay deploy -- --env-file .env.local
```

Alchemy defaults personal deployments to the `dev_$USER` stage. Relay custom domains apply the same
DNS-safe sanitization as Alchemy physical resource names, so `prod` uses
`relay.<RELAY_API_ZONE_NAME>` and `dev_julius` uses
`relay-dev-julius.<RELAY_API_ZONE_NAME>`. Managed environment endpoints are provisioned below
`RELAY_TUNNEL_ZONE_NAME`, which may be a different Cloudflare zone. Production tunnel hostnames use
`prod-<digest>.<RELAY_TUNNEL_ZONE_NAME>`; personal stages use
`<stage>-<digest>.<RELAY_TUNNEL_ZONE_NAME>`. `RELAY_DOMAIN` remains available as an explicit API
domain override.

The stack's `PublishClientConfig` action ([`src/clientConfig.ts`](./src/clientConfig.ts)) writes the
deployed relay URL and tracing configuration into the repository-root `.env`, so subsequent source
builds point at the relay that was just deployed without copying values manually. It runs only when
one of those outputs changed, and `T3CODE_RELAY_CLIENT_CONFIG_ENV` redirects it to another file.

### Deployment CI

The relay is versioned separately from client releases. `.github/workflows/deploy-relay.yml` plans
the `prod` stage on every push to `main`; when Alchemy detects changes (or `force` is set on
`workflow_dispatch`), it deploys the persistent `staging` stage (using the un-gated `relay-staging`
GitHub environment) and runs `test:live` against it before deploying `prod`. Stable and nightly
release builds both resolve their static public config from the `production` GitHub environment.
Labeling a same-repository PR `relay:preview` deploys a `pr-<number>` stage, verifies it with
`test:live`, and the cleanup workflow tears it down; see
[`relay-preview.yml`](../../.github/workflows/relay-preview.yml). Developers can deploy personal
non-production stages locally with any stage name other than `prod`.

The repository must define these Actions variables shared by relay deployments:

- `CLOUDFLARE_ACCOUNT_ID`
- `PLANETSCALE_ORGANIZATION`
- `AXIOM_ORG_ID`

The repository must define these Actions secrets shared by relay deployments:

- `CLOUDFLARE_API_TOKEN`
- `PLANETSCALE_API_TOKEN_ID`
- `PLANETSCALE_API_TOKEN`
- `AXIOM_TOKEN`

The `production` GitHub environment must define these Actions variables:

- `ALCHEMY_STATE_ROLE_ARN`, the `production` role from `infra/state-key` (also set on
  `relay-staging`, `relay-preview` and `relay-preview-cleanup` with their own roles)
- `RELAY_API_ZONE_NAME`
- `RELAY_TUNNEL_ZONE_NAME`
- `RELAY_DOMAIN` if overriding the derived production relay domain
- `RELAY_ALERT_NOTIFIER_ID`, the Axiom notifier that relay alerts page. Without it the deployment
  creates no monitors or health dashboard. See
  [Relay alerts](../../docs/operations/05_relay-observability.md#alerts).
- `RELAY_WARNING_NOTIFIER_ID`, optional, the Axiom notifier for relay warnings
- `CLERK_PUBLISHABLE_KEY`
- `CLERK_JWT_AUDIENCE`
- `CLERK_JWT_TEMPLATE`
- `APNS_ENVIRONMENT`
- `APNS_TEAM_ID`
- `APNS_KEY_ID`
- `APNS_BUNDLE_ID`

The `production` GitHub environment must define these Actions secrets:

- `CLERK_SECRET_KEY`
- `APNS_PRIVATE_KEY`
- `FCM_SERVICE_ACCOUNT` when Android push is enabled
- `T3CHAT_LINK_SECRET`, optional, shared with T3 Chat's `T3CODE_LINK_SECRET`. Without it the
  T3 Chat account link is off. Local and preview stages can set `T3CHAT_URL` to point
  at another T3 Chat deployment; production uses `https://t3.chat`.

The account-scoped repository credentials are consumed by Alchemy while provisioning relay stages; they
are not bound into the relay Worker. The production deployment uses an Axiom personal access token,
so `AXIOM_ORG_ID` must accompany `AXIOM_TOKEN`. The release workflow reads the production relay's
derived public URL and Clerk publishable key from the same environment for downstream desktop, CLI,
and hosted web builds.

See:

- [T3 Connect setup](../../docs/operations/02_connect-setup.md) for Clerk keys, JWT templates, and sign-up restrictions.
- [Relay Observability](../../docs/operations/05_relay-observability.md) for deployment tracing and diagnostics.
- [T3 Connect architecture](../../docs/internals/06_t3-connect.md) for environment linking and trust boundaries.
