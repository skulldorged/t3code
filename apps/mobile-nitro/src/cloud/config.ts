import { normalizeSecureRelayUrl } from "@t3tools/shared/relayUrl";

// Fork: set by `bundler/connectConfig.ts`; absent outside a bundle.
declare const __T3_RELAY_URL__: string | undefined;
declare const __T3_CONNECT_AUTH_MODE__: string | undefined;

const configuredRelayUrl = normalizeSecureRelayUrl(
  typeof __T3_RELAY_URL__ === "string" ? __T3_RELAY_URL__ : "",
);

// Production T3 Connect public configuration, the same values the store builds embed.
export const CLERK_PUBLISHABLE_KEY = "pk_live_Y2xlcmsudDMuY29kZXMk";
export const CLERK_RELAY_JWT_TEMPLATE = "t3-relay";
export const RELAY_URL = configuredRelayUrl ?? "https://relay.t3.codes";

/** Fork: the relay signs accounts in itself instead of Clerk. */
export const SELF_HOSTED_AUTH =
  configuredRelayUrl !== null &&
  typeof __T3_CONNECT_AUTH_MODE__ === "string" &&
  __T3_CONNECT_AUTH_MODE__ === "self-hosted";
