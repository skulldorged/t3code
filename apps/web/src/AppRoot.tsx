import { RouterProvider } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { ElectronBrowserHost } from "./browser/ElectronBrowserHost";
import { QuitHoldOverlay } from "./components/QuitHoldOverlay";
import { I18nProvider } from "./i18n/I18nProvider";
import { AppAtomRegistryProvider } from "./rpc/atomRegistry";
import type { AppRouter } from "./router";

// Keep webviews outside the router but inside its atom registry so route changes preserve them.
// An auth shell renders its own dialogs beside the app, so it sits inside the translation provider too.
export function AppRoot({
  router,
  authShell,
}: {
  readonly router: AppRouter;
  readonly authShell?: ((app: ReactNode) => ReactNode) | undefined;
}) {
  const app = (
    <AppAtomRegistryProvider>
      <RouterProvider router={router} />
      <ElectronBrowserHost />
      <QuitHoldOverlay />
    </AppAtomRegistryProvider>
  );
  return <I18nProvider>{authShell ? authShell(app) : app}</I18nProvider>;
}
