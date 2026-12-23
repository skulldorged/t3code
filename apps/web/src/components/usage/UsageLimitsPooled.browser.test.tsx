import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { UsageLimitSourceId } from "@t3tools/contracts/usageLimitSourceId";
import { CHATGPT_USAGE_URL } from "@t3tools/shared/usageLimits";
import { describe, expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../../test/render";
import { resolveLowLimitSignal } from "../chat/ComposerUsageLimits";
import {
  deriveProviderInstanceEntries,
  resolveProviderInstanceInitials,
} from "~/providerInstances";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { UsageLimitsPooled } from "./UsageLimitsPooled";

const checkedAt = "2026-10-25T16:00:00.000Z";
const now = Date.parse("2026-01-01T00:00:00.000Z");

function managedChatGpt(instanceId: string, displayName: string): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make("codex"),
    displayName,
    enabled: true,
    installed: true,
    version: "0.164.0",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt,
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits: {
      checkedAt,
      windows: [],
      unavailable: { reason: "unsupported", message: "Track usage in ChatGPT." },
      externalUsage: { label: "ChatGPT usage", url: CHATGPT_USAGE_URL },
    },
  };
}

function claude(instanceId: string, usedPercent: number, resetsAt: string): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make("claudeAgent"),
    displayName: "Claude",
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated", email: `${instanceId}@example.com` },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits: {
      checkedAt: "2026-01-01T00:00:00.000Z",
      windows: [
        {
          id: "seven_day",
          kind: "weekly",
          label: "Weekly",
          usedPercent,
          resetsAt,
          windowDurationMins: 7 * 24 * 60,
        },
      ],
    },
  };
}

describe("pooled composer usage warning", () => {
  it.each([
    { remaining: [0, 0, 0, 87], model: "claude-fable-5-2", expected: null },
    { remaining: [0, 0, 0, 0], model: "claude-fable-5-2", unknown: true, expected: null },
    { remaining: [0, 0, 0, 87], model: "claude-opus-5-5", expected: 22 },
    { remaining: [0, 0, 0, 0], model: "claude-opus-5-5", expected: 0 },
    { remaining: [0, 45], model: "claude-opus-5-5", expected: 23 },
    { remaining: [0, 0], model: "claude-opus-5-5", expired: true, expected: null },
    { remaining: [0, 87], model: "claude-fable-5-2", session: [0, 0], expected: 0 },
  ])("uses the governing pool for $model with $remaining weekly remaining", (scenario) => {
    const { remaining, model, expected } = scenario;
    const selected = {
      ...managedChatGpt("proxy", "Claude proxy"),
      driver: ProviderDriverKind.make("claudeAgent"),
      usageLimits: undefined,
    };
    const source = {
      id: UsageLimitSourceId.make("pool"),
      kind: "cliproxy" as const,
      label: "Pooled accounts",
      checkedAt,
      accounts: remaining.map((left, index) => ({
        id: `account-${index}`,
        driver: selected.driver,
        usageLimits: {
          checkedAt,
          ...("unknown" in scenario && index < 3
            ? { unavailable: { reason: "probeFailed" as const } }
            : {}),
          windows: [
            {
              id: "seven_day",
              kind: "weekly" as const,
              label: "Weekly",
              usedPercent: 100 - left,
              resetsAt: "expired" in scenario ? "2026-10-24T16:00:00.000Z" : undefined,
            },
            {
              id: "seven_day_fable",
              kind: "weekly" as const,
              label: "Weekly · Fable",
              usedPercent: 100 - [66, 83, 91, 97][index]!,
              resetsAt: "expired" in scenario ? "2026-10-24T16:00:00.000Z" : undefined,
            },
            ...("session" in scenario
              ? [
                  {
                    id: "five_hour",
                    kind: "session" as const,
                    label: "Session",
                    usedPercent: 100 - scenario.session[index]!,
                  },
                ]
              : []),
          ],
        },
      })),
    };
    const signal = resolveLowLimitSignal(
      selected,
      [selected],
      [source],
      EnvironmentId.make("desk"),
      model,
      Date.parse(checkedAt),
    );
    expect(signal ? 100 - signal.window.usedPercent : null).toBe(expected);
  });

  it("renders inline code and an empty state when only provider notices exist", async () => {
    const codexSignedOut: ServerProvider = {
      ...managedChatGpt("codex", "Codex"),
      status: "error",
      auth: { status: "unauthenticated" },
      message: "Codex CLI is not authenticated. Run `codex login` and try again.",
      usageLimits: {
        checkedAt,
        windows: [],
        unavailable: {
          reason: "probeFailed",
          message: "Codex CLI is not authenticated. Run `codex login` and try again.",
        },
      },
    };
    const presentations = new Map([
      [
        EnvironmentId.make("local"),
        {
          entry: { target: { label: "local" } },
          serverConfig: {
            providers: [codexSignedOut],
            usageLimitSources: [],
          },
        },
      ],
    ]);

    await using screen = await render(
      <UsageLimitsPooled presentations={presentations as never} now={Date.parse(checkedAt)} />,
    );

    const code = screen.container.querySelector("code");
    expect(code?.textContent).toBe("codex login");
    expect(screen.container.textContent).not.toContain("`codex login`");
    await expect.element(screen.getByText("No limits to show")).toBeVisible();
  });
});

it.each([
  ["default account resets first", "2026-01-03T00:00:00.000Z", "2026-01-07T00:00:00.000Z"],
  ["second account resets first", "2026-01-07T00:00:00.000Z", "2026-01-03T00:00:00.000Z"],
])("popover badges match the model picker when the %s", async (_, defaultReset, secondReset) => {
  const providers = [
    claude("claudeAgent", 88, defaultReset),
    claude("claudeAgent_2", 0, secondReset),
  ];
  const entries = deriveProviderInstanceEntries(providers);
  const [defaultBadge, secondBadge] = entries.map((entry) =>
    resolveProviderInstanceInitials(entry, entries),
  );
  expect(defaultBadge).not.toBe(secondBadge);

  await using screen = await render(
    <RegistryContext.Provider value={appAtomRegistry}>
      <UsageLimitsPooled
        now={now}
        presentations={
          new Map([
            [
              EnvironmentId.make("primary"),
              { entry: { target: { label: "Local" } }, serverConfig: { providers } },
            ],
          ])
        }
      />
    </RegistryContext.Provider>,
  );

  const popoverBadge = async (segment: RegExp, left: string) => {
    await screen.getByRole("button", { name: segment }).first().hover();
    // The outgoing segment's panel stays mounted while the shared popover moves.
    const panel = () => page.getByRole("dialog").query()?.querySelector("[data-current]");
    await expect.poll(() => panel()?.textContent).toContain(left);
    return panel()?.querySelector("[aria-hidden]:not(svg)")?.textContent;
  };
  expect({
    default: await popoverBadge(/12% left/, "12%"),
    second: await popoverBadge(/100% left/, "100%"),
  }).toEqual({ default: defaultBadge, second: secondBadge });
});
