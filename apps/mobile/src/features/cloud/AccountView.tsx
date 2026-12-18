import {
  AuthView,
  type UserProfileCustomPage,
  UserProfileView,
} from "@clerk/expo/native-components";
import { useEffect, useState, useSyncExternalStore } from "react";
import { View } from "react-native";

import { AppBar } from "../../components/ui/AppBar";
import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { useAuth } from "./cloudAuth";
import { SelfHostedDevices } from "./SelfHostedDevices";
import {
  selfHostedAuth,
  selfHostedAuthEnabled,
  signInSelfHosted,
  signOutSelfHosted,
} from "./selfHostedAuth";
import { T3ConnectProfilePage } from "./T3ConnectProfilePage";

const USER_PROFILE_CUSTOM_PAGES = [
  {
    path: "t3-connect",
    label: "T3 Connect",
    icon: "globe",
    content: <T3ConnectProfilePage />,
  },
] satisfies UserProfileCustomPage[];

/** Sign-in or the profile. Signing in or out finishes its job, so it closes. */
export function AccountView(props: { readonly onClose: () => void }) {
  return selfHostedAuthEnabled ? (
    <SelfHostedAccountView onClose={props.onClose} />
  ) : (
    <ClerkAccountView onClose={props.onClose} />
  );
}

function ClerkAccountView(props: { readonly onClose: () => void }) {
  const { isLoaded, isSignedIn } = useAuth({ treatPendingAsSignedOut: false });
  // Fixed once Clerk loads, so signing out closes the profile instead of flashing the
  // sign-in form, and signing in closes before onboarding presents its own sheet.
  const [shownSignedIn, setShownSignedIn] = useState<boolean | null>(null);
  if (isLoaded && shownSignedIn === null) setShownSignedIn(isSignedIn === true);
  const { onClose } = props;

  // Clerk reports sign-in and sign-out only through its auth store (the native views and the
  // T3 Connect page can each change it), so this follows that store.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes the sheet when Clerk's auth store reports a sign-in or sign-out
  useEffect(() => {
    if (shownSignedIn !== null && isLoaded && (isSignedIn === true) !== shownSignedIn) onClose();
  }, [isLoaded, isSignedIn, onClose, shownSignedIn]);

  return (
    <View collapsable={false} className="flex-1 overflow-hidden bg-sheet">
      {shownSignedIn === null ? null : shownSignedIn ? (
        <UserProfileView
          customPages={USER_PROFILE_CUSTOM_PAGES}
          isDismissible={false}
          onHostBack={onClose}
        />
      ) : (
        <AuthView isDismissible={false} onHostBack={onClose} />
      )}
    </View>
  );
}

function SelfHostedAccountView(props: { readonly onClose: () => void }) {
  const { isLoaded, isSignedIn } = useAuth();
  const authState = useSyncExternalStore(selfHostedAuth.subscribe, selfHostedAuth.getSnapshot);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = (operation: () => Promise<void>) => {
    setPending(true);
    setError(null);
    void operation()
      .catch((cause: unknown) => {
        setError(cause instanceof Error ? cause.message : "T3 Connect sign-in failed.");
      })
      .finally(() => setPending(false));
  };
  const accountControls = (
    <View className="gap-4 px-6 py-6">
      <AppText className="text-lg font-semibold text-foreground">
        {isSignedIn ? "Signed in to T3 Connect" : "Sign in to T3 Connect"}
      </AppText>
      {!isSignedIn ? (
        <AppText className="text-base text-foreground-muted">
          Continue in your browser to sign in. Your sign-in is remembered on this device.
        </AppText>
      ) : null}
      {error || authState.error ? (
        <AppText className="text-base text-danger-foreground">{error ?? authState.error}</AppText>
      ) : null}
      <Button
        label={
          !isLoaded
            ? "Retry loading sign-in"
            : isSignedIn
              ? "Sign out of this device"
              : "Continue to sign in"
        }
        loading={pending}
        tone={isSignedIn ? "danger" : "primary"}
        onPress={() =>
          run(!isLoaded ? selfHostedAuth.load : isSignedIn ? signOutSelfHosted : signInSelfHosted)
        }
      />
    </View>
  );
  return (
    <View collapsable={false} className="flex-1 overflow-hidden bg-sheet">
      <AppBar title="T3 Connect" onBack={props.onClose} />
      {isSignedIn ? (
        <T3ConnectProfilePage header={accountControls} footer={<SelfHostedDevices />} />
      ) : (
        accountControls
      )}
    </View>
  );
}
