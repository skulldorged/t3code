import { useClerk } from "@clerk/react";
import { isSelfHostedConnect } from "../../cloud/selfHostedAuth";

function useClerkStatusLoadFailed() {
  return useClerk().status === "error";
}

// Self-hosted sign-in mounts no ClerkProvider, so useClerk would throw there.
export const useClerkLoadFailed = isSelfHostedConnect() ? () => false : useClerkStatusLoadFailed;

export function retryClerkLoad() {
  // Clerk never retries a failed script load. managedAuth starts it over when the
  // network returns; for any other failure a reload is the only recovery.
  window.location.reload();
}
