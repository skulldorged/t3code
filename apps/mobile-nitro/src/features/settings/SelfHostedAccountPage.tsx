// Fork: the T3 Account sheet for a self-hosted relay, in place of Clerk's sign-in and profile.
import { msg } from "gt-i18n";
import { type ReactNode, useEffect, useState, useSyncExternalStore } from "react";
import { Text, View } from "nitro-ui-renderer";

import {
  getSelfHostedAuth,
  listSelfHostedSessions,
  revokeSelfHostedSession,
  type SelfHostedDeviceSession,
  signInSelfHosted,
  subscribeSelfHostedAuth,
} from "../../cloud/selfHostedAuth.ts";
import { m as mNow, useMessages } from "../../i18n/messages.ts";
import { signOutOfConnect } from "../../state/cloud.ts";
import { Button } from "../../ui/Button.tsx";
import { ScrollPage } from "../../ui/ScrollPage.tsx";
import { useTheme } from "../../ui/theme.ts";
import { confirmAlert } from "../../ui/uikit.ts";

const signedInAtFormatter = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

function errorText(cause: unknown): string {
  return cause instanceof Error ? cause.message : mNow(msg("Try again in a moment."));
}

/** Runs one request at a time and keeps its failure for the row that started it. */
function useRequest() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = (operation: () => Promise<void>) => {
    setPending(true);
    setError(null);
    void operation()
      .catch((cause: unknown) => setError(errorText(cause)))
      .finally(() => setPending(false));
  };
  return { pending, error, run };
}

function ErrorText(props: { readonly children: string }) {
  const theme = useTheme();
  return (
    <Text fontSize={14} lineHeight={20} color={theme.danger} numberOfLines={0}>
      {props.children}
    </Text>
  );
}

function AccountControls() {
  const theme = useTheme();
  const m = useMessages();
  const auth = useSyncExternalStore(subscribeSelfHostedAuth, getSelfHostedAuth);
  const request = useRequest();
  const signedIn = auth.account !== null;
  const error = request.error ?? auth.error;

  const signOut = async () => {
    const confirmed = await confirmAlert({
      title: mNow(msg("Sign out?")),
      message: mNow(msg("Environments reached through T3 Connect are removed from this device.")),
      confirmTitle: mNow(msg("Sign out")),
      destructive: true,
    });
    if (confirmed) request.run(signOutOfConnect);
  };

  return (
    <View layout={{ gap: 16, paddingLeft: 24, paddingRight: 24, paddingTop: 24 }}>
      <Text fontSize={16} lineHeight={22} color={theme.clerkForeground} numberOfLines={0}>
        {signedIn
          ? (auth.account.email ?? m(msg("Signed in")))
          : m(msg("Continue in your browser to sign in. This device stays signed in."))}
      </Text>
      {error === null ? null : <ErrorText>{error}</ErrorText>}
      <Button
        label={signedIn ? m(msg("Sign out")) : m(msg("Continue to sign in"))}
        tone={signedIn ? "danger" : "primary"}
        fullWidth
        disabled={request.pending}
        onPress={() => (signedIn ? void signOut() : request.run(signInSelfHosted))}
      />
    </View>
  );
}

function SignedInDevices() {
  const theme = useTheme();
  const m = useMessages();
  const request = useRequest();
  const [sessions, setSessions] = useState<ReadonlyArray<SelfHostedDeviceSession>>([]);
  const refresh = () => request.run(async () => setSessions(await listSelfHostedSessions()));
  useEffect(refresh, []);

  const revoke = async (session: SelfHostedDeviceSession, label: string) => {
    const confirmed = await confirmAlert({
      title: mNow(msg("Revoke this session?")),
      message: mNow(msg`“${{ device: label }}” will have to sign in again.`),
      confirmTitle: mNow(msg("Revoke")),
      destructive: true,
    });
    if (!confirmed) return;
    request.run(async () => {
      await revokeSelfHostedSession(session.id);
      setSessions((current) => current.filter(({ id }) => id !== session.id));
    });
  };

  if (sessions.length === 0 && request.error === null) return null;
  return (
    <View layout={{ gap: 16, paddingLeft: 24, paddingRight: 24, paddingTop: 32 }}>
      <Text fontSize={12} fontWeight="medium" color={theme.clerkForegroundMuted}>
        {m(msg("Signed-in devices")).toUpperCase()}
      </Text>
      {request.error === null ? null : (
        <>
          <ErrorText>{request.error}</ErrorText>
          <Button compact label={m(msg("Retry"))} disabled={request.pending} onPress={refresh} />
        </>
      )}
      {sessions.map((session) => {
        const label = session.label || m(msg("T3 Connect device"));
        const signedInAt = new Date(session.createdAt);
        return (
          <View key={session.id} layout={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
            <View layout={{ flex: 1, gap: 2 }}>
              <Text fontSize={16} color={theme.clerkForeground} numberOfLines={1}>
                {label}
              </Text>
              {Number.isNaN(signedInAt.getTime()) ? null : (
                <Text fontSize={14} color={theme.clerkForegroundMuted}>
                  {m(msg`Signed in ${{ date: signedInAtFormatter.format(signedInAt) }}`)}
                </Text>
              )}
            </View>
            <Button
              compact
              tone="danger"
              label={m(msg("Revoke"))}
              disabled={request.pending}
              onPress={() => void revoke(session, label)}
            />
          </View>
        );
      })}
    </View>
  );
}

/** Sign-in while signed out; the T3 Connect page between the account and its devices after. */
export function SelfHostedAccountPage(props: {
  readonly renderProfile: (header: ReactNode, footer: ReactNode) => ReactNode;
}) {
  const theme = useTheme();
  const { account } = useSyncExternalStore(subscribeSelfHostedAuth, getSelfHostedAuth);
  if (account !== null) {
    return props.renderProfile(
      <AccountControls key="account" />,
      <SignedInDevices key="devices" />,
    );
  }
  return (
    <ScrollPage paddingBottom={32} background={theme.clerkPage}>
      <AccountControls key="account" />
    </ScrollPage>
  );
}
