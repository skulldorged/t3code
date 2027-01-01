import type { getClerkInstance } from "@clerk/expo";
import { selfHostedAuth } from "./selfHostedAuth";
import {
  createCloudAccountService,
  ManagedRelay,
  type ManagedRelaySessionInput,
} from "@t3tools/client-runtime/relay";
import {
  reportAtomCommandResult,
  runAtomCommand,
  settleAsyncResult,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import * as Effect from "effect/Effect";

import { runtime } from "../../lib/runtime";
import { appAtomRegistry } from "../../state/atom-registry";
import {
  getComposerCloudAccountId,
  restoreCloudComposerDrafts,
} from "../../state/use-composer-drafts";
import {
  releaseAgentAwarenessRelayTokenProvider,
  setAgentAwarenessRelayTokenProvider,
  unregisterAgentAwarenessDeviceForCurrentUser,
} from "../agent-awareness/remoteRegistration";
import {
  invalidateBackgroundManagedRelayAuth,
  refreshBackgroundManagedRelayAuth,
} from "./backgroundManagedRelayAuth";
import { removeCloudEnvironments } from "./cloud-drafts";
import { clearConnectOnboardingRequest, requestConnectOnboarding } from "./connectOnboarding";
import { managedRelaySessionOwnership } from "./managedRelaySessionOwnership";
import { resolveRelayClerkTokenOptions } from "./publicConfig";
import { relaySessionRestore } from "./relaySessionRestore";

type ClerkInstance =
  | Pick<ReturnType<typeof getClerkInstance>, "addListener" | "session">
  | typeof selfHostedAuth;

export function deactivateCloudRelayAccount(): void {
  relaySessionRestore.forget();
  setAgentAwarenessRelayTokenProvider(null);
  invalidateBackgroundManagedRelayAuth();
  managedRelaySessionOwnership.clear();
  void refreshBackgroundManagedRelayAuth();
}

export function activateCloudRelayAccount(
  accountId: string,
  tokenProvider: () => Promise<string | null>,
  readSignIn?: ManagedRelaySessionInput["readSignIn"],
): void {
  setAgentAwarenessRelayTokenProvider(tokenProvider, accountId);
  managedRelaySessionOwnership.setOwner("ui", {
    accountId,
    readClerkToken: relaySessionRestore.remember(accountId, tokenProvider),
    ...(readSignIn ? { readSignIn } : {}),
  });
  void refreshBackgroundManagedRelayAuth();
}

function clerkTokenReader(clerk: ClerkInstance): () => Promise<string | null> {
  return async () =>
    clerk.session ? await clerk.session.getToken(resolveRelayClerkTokenOptions()) : null;
}

/** The plain session token only says who is signed in. Fresh, so a sign-out elsewhere shows. */
const signInReader = (clerk: ClerkInstance) => {
  // Self-hosted sign-in has no separate session to read: its token refresh already shows a sign-out.
  if (clerk === selfHostedAuth) return undefined;
  const clerkSource = clerk as Exclude<ClerkInstance, typeof selfHostedAuth>;
  return () => {
    const { session } = clerkSource;
    return session
      ? { id: session.id, readToken: () => session.getToken({ skipCache: true }) }
      : null;
  };
};

const cleanUpCloudAccount = async (
  clerk: ClerkInstance,
  accountId: string | null,
  wasActive: boolean,
) => {
  const removal = await runAtomCommand(appAtomRegistry, removeCloudEnvironments, accountId, {
    reportFailure: false,
    reportDefect: false,
  });
  if (removal._tag !== "Success") throw squashAtomCommandFailure(removal);
  const results = await Promise.all([
    settleAsyncResult(() =>
      runtime.runPromiseExit(
        ManagedRelay.ManagedRelayClient.pipe(Effect.flatMap((client) => client.resetTokenCache)),
      ),
    ),
    ...(wasActive
      ? [
          settleAsyncResult(() =>
            runtime.runPromiseExit(
              unregisterAgentAwarenessDeviceForCurrentUser(clerkTokenReader(clerk)),
            ),
          ),
        ]
      : []),
  ]);
  for (const result of results) {
    reportAtomCommandResult(result, { label: "cloud account cleanup" });
  }
};

export const cloudAccountService = createCloudAccountService<ClerkInstance>({
  deactivate: deactivateCloudRelayAccount,
  // Detaching is not a sign-out: the user is usually still signed in, so keep
  // lock-screen activities and the persisted registration for the next attach.
  detach: () => {
    releaseAgentAwarenessRelayTokenProvider();
    managedRelaySessionOwnership.releaseOwner("ui");
    void refreshBackgroundManagedRelayAuth();
  },
  // Restoring drafts must not hold up machines whose token expired while the app was closed.
  onAccountObserved: (accountId, clerk) =>
    relaySessionRestore.observe(accountId, {
      readClerkToken: clerkTokenReader(clerk),
      readSignIn: signInReader(clerk),
    }),
  // A not-yet-presented onboarding request belongs to the account that left.
  onSignOutTransition: clearConnectOnboardingRequest,
  cleanUp: ({ source, accountId, wasActive }) => cleanUpCloudAccount(source, accountId, wasActive),
  prepare: async ({ source, accountId, isCurrent }) => {
    // Neither waits for the launch to end: the list would show another account's threads, and a
    // quick exit would leave the Live Activity to the background, where iOS creates none.
    const storedAccount = await getComposerCloudAccountId();
    if (storedAccount !== null && storedAccount !== accountId) {
      await cleanUpCloudAccount(source, storedAccount, false);
    }
    if (!isCurrent()) return;
    await restoreCloudComposerDrafts(accountId);
  },
  activate: ({ source, accountId, isAccountTransition }) => {
    activateCloudRelayAccount(accountId, clerkTokenReader(source), signInReader(source));
    // Issued after cleanup so the sheet never lists the previous account's environments.
    if (isAccountTransition) requestConnectOnboarding(accountId);
  },
});
