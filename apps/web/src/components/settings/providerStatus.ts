import type { ProviderStatusKey } from "@t3tools/client-runtime/provider-status";
import type { StatusDotTone } from "../ui/status-dot";

export const PROVIDER_STATUS_STYLES = {
  disabled: {
    dot: "neutral",
  },
  error: {
    dot: "danger",
  },
  neutral: {
    dot: "neutral",
  },
  ready: {
    dot: "success",
  },
  warning: {
    dot: "warning",
  },
} as const satisfies Record<ProviderStatusKey, { readonly dot: StatusDotTone }>;
