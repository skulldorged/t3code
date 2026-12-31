import { managedRuntimeModeDenial } from "@t3tools/client-runtime/contract-labels";
import type { WorktreeSubmodules } from "@t3tools/contracts/environment";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import { createModelSelection, pickModelSelection } from "@t3tools/shared/model";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { FolderGit2Icon, FolderIcon, GitBranchIcon } from "lucide-react";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";

import { useClientSettings } from "../../hooks/useSettings";
import {
  defaultModelSelectionsAreMixed,
  getCustomModelOptionsByInstance,
  resolveAppModelSelectionState,
  selectsPlanAgent,
} from "../../modelSelection";
import { providerInstanceEntriesFor } from "../../providerInstances";
import {
  useEnvironmentProvidersIgnoringCheckedAt,
  useEnvironments,
} from "../../state/environments";
import { firstManagedDenial } from "../../state/managedPolicy";
import { EMPTY_SERVER_PROVIDERS } from "../../state/server";
import { resolveEnvModeLabel, WORKTREE_SUBMODULES_LABELS } from "../BranchToolbar.logic";
import { runtimeModeConfig, runtimeModeOptions } from "../chat/runtimeModeConfig";
import { PULL_REQUEST_MERGE_METHOD_LABELS } from "../pullRequest/pullRequestDetail.logic";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { toastManager } from "../ui/toast";
import { Switch } from "../ui/switch";
import { resolveDefaultModelSettingsPresentation } from "./ProjectDefaultsSettings.logic";
import type { ProjectSettingsCategory } from "./ProjectSettingsPanel";
import { ProjectSourceControlAccountRow } from "./SourceControlAccountSettings";
import { useSearchableSetting, useSettingsSubsection } from "./settingsSearch";
import { useSettingsScope } from "./SettingsScopeContext";
import { SettingsModelPicker } from "./SettingsModelPicker";
import { useScopedModelDisabledReason } from "./useScopedModelAvailability";
import { SettingResetButton, SettingsRow, SettingsSection } from "./settingsLayout";
import {
  useScopedSettings,
  useScopedSettingsMixed,
  useScopedSettingSource,
  useUpdateScopedSettings,
} from "./useScopedSettings";

const WORKTREE_SUBMODULES_OPTIONS = ["recursive", "top-level", "none"] as const;
function isWorktreeSubmodules(value: string | null): value is WorktreeSubmodules {
  return value !== null && (WORKTREE_SUBMODULES_OPTIONS as readonly string[]).includes(value);
}

export function ProjectDefaultsSettings({ category }: { category: ProjectSettingsCategory }) {
  const subsection = useSettingsSubsection();
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const m = useMessages();
  const { scope, target, targets, connectedEnvironments } = useSettingsScope();
  const settings = useScopedSettings();
  const clientSettings = useClientSettings();
  const updateSettings = useUpdateScopedSettings();
  const navigate = useNavigate();
  const { environments } = useEnvironments();
  const providersByEnvironment = useEnvironmentProvidersIgnoringCheckedAt();
  const representative = target
    ? environments.find((environment) => environment.environmentId === target.environmentId)
    : undefined;
  const providers =
    (representative?.serverConfig
      ? providersByEnvironment.get(representative.environmentId)
      : undefined) ?? EMPTY_SERVER_PROVIDERS;
  const entries = providerInstanceEntriesFor(providers, settings, target?.projectId ?? null);
  const presentation = resolveDefaultModelSettingsPresentation(
    {
      entries,
      providers,
      settings,
      projectId: target?.projectId ?? null,
    },
    m,
  );
  const selection = presentation.selection;
  const modelOptions = getCustomModelOptionsByInstance(
    settings,
    providers,
    selection?.instanceId,
    selection?.model,
  );
  const activeEntry = entries.find((entry) => entry.instanceId === selection?.instanceId);
  const mixedModel = defaultModelSelectionsAreMixed(
    clientSettings,
    targets.map((candidate) => ({
      projectId: candidate.projectId,
      settings: candidate.settings,
      providers: providersByEnvironment.get(candidate.environmentId) ?? EMPTY_SERVER_PROVIDERS,
    })),
  );
  const automaticModel =
    targets.length > 0 &&
    targets.every((candidate) => candidate.settings.defaultModelSelection === null);
  const mixedFallback = useScopedSettingsMixed(["fallbackModelSelection"]);
  const fallbackSelection = settings.fallbackModelSelection ?? selection;
  const fallbackEntry = entries.find((entry) => entry.instanceId === fallbackSelection?.instanceId);
  const fallbackModelOptions = getCustomModelOptionsByInstance(
    settings,
    providers,
    fallbackSelection?.instanceId,
    fallbackSelection?.model,
    { keepHiddenSelection: settings.fallbackModelSelection !== null && !mixedFallback },
  );
  const mixedPermissions = useScopedSettingsMixed(["defaultRuntimeMode"]);
  const PermissionIcon = runtimeModeConfig[settings.defaultRuntimeMode].icon;
  const mixedWorkspace = useScopedSettingsMixed(["defaultThreadEnvMode"]);
  const mixedBrowser = useScopedSettingsMixed(["enableAgentBrowserAccess"]);
  const mixedAutoPull = useScopedSettingsMixed(["defaultAutoPull"]);
  const mixedAgentCredits = useScopedSettingsMixed(["removeAgentCreditsOnMerge"]);
  const mixedMergeMethod = useScopedSettingsMixed(["pullRequestMergeMethod"]);
  const modelSource = useScopedSettingSource(["defaultModelSelection"]);
  const mixedWorthKnowingEnabled = useScopedSettingsMixed(["worthKnowingEnabled"]);
  const mixedWorthKnowingModel = useScopedSettingsMixed(["worthKnowingModelSelection"]);
  const isProjectScope = scope.kind === "project" || scope.kind === "checkout";
  // A repository's account is a setting of its environment, so its checkouts there share one row.
  const accountTargets = targets.flatMap((candidate, index) =>
    candidate.projectId === null ||
    targets.findIndex((other) => other.environmentId === candidate.environmentId) !== index
      ? []
      : [{ ...candidate, projectId: candidate.projectId }],
  );
  const unavailable = connectedEnvironments.length === 0;
  const effective = target
    ? resolveProjectSettings(target.settings, null, null, null).settings
    : null;

  const modelDisabledReason = useScopedModelDisabledReason(
    "defaultModelSelection",
    settings,
    entries,
  );
  const effortDisabledReason = selection
    ? modelDisabledReason(selection.instanceId, selection.model)
    : null;

  // The observer runs one tool-less request, so only providers that generate text qualify.
  const textGenerationProviders = providers.filter(
    (provider) => provider.supportsTextGeneration !== false,
  );
  const worthKnowingEntries = providerInstanceEntriesFor(
    textGenerationProviders,
    settings,
    target?.projectId ?? null,
  );
  const usesWorthKnowingModel = settings.worthKnowingModelSelection !== null;
  // Off, this is what switching it on starts from: the default model, if it can be used.
  const worthKnowingSelection = resolveAppModelSelectionState(
    {
      ...settings,
      textGenerationModelSelection:
        settings.worthKnowingModelSelection ?? selection ?? settings.textGenerationModelSelection,
    },
    textGenerationProviders,
  );
  const worthKnowingModelOptions = getCustomModelOptionsByInstance(
    settings,
    textGenerationProviders,
    worthKnowingSelection.instanceId,
    worthKnowingSelection.model,
  );
  const worthKnowingEntry = worthKnowingEntries.find(
    (entry) => entry.instanceId === worthKnowingSelection.instanceId,
  );
  const canUseWorthKnowingModel =
    worthKnowingEntry?.enabled === true && worthKnowingEntry.isAvailable;

  const setWorthKnowingModel = (value: ModelSelection | null) => {
    const reason = value ? modelDisabledReason(value.instanceId, value.model) : null;
    if (reason) {
      toastManager.add({
        type: "error",
        title: "Worth knowing model not saved",
        description: reason,
      });
      return;
    }
    updateSettings({ worthKnowingModelSelection: value });
  };

  const setModel = (value: ModelSelection | null) => {
    const reason = value ? modelDisabledReason(value.instanceId, value.model) : null;
    if (reason) {
      toastManager.add({
        type: "error",
        title: gt`Default model not saved`,
        description: reason,
      });
      return;
    }
    updateSettings({ defaultModelSelection: value });
  };

  const modelRow = (
    <SettingsRow
      serverScoped
      settingKeys={["defaultModelSelection"]}
      mixed={mixedModel}
      id="default-model"
      title={gt`Model`}
      description={
        isProjectScope
          ? gt`Model for new threads in this project.`
          : !unavailable && modelSource !== "project" && automaticModel && !mixedModel && selection
            ? gt`New threads use the current thread’s model or your last pick, then the model shown here. Projects can override this.`
            : gt`Default model for new threads. Projects can override it.`
      }
      status={
        mixedModel
          ? automaticModel
            ? gt`Automatic defaults differ. Select one environment or choose a shared model to edit effort.`
            : gt`Defaults differ. Select one environment or choose a shared model to edit effort.`
          : (presentation.providerNote ?? effortDisabledReason)
      }
      resetAction={
        settings.defaultModelSelection !== null ? (
          <SettingResetButton
            ariaLabel={gt`Reset default model to default`}
            onClick={() => setModel(null)}
          />
        ) : null
      }
      control={
        selection ? (
          <SettingsModelPicker
            environmentId={representative?.environmentId ?? null}
            activeInstanceId={selection.instanceId}
            model={selection.model}
            instanceEntries={entries}
            modelOptionsByInstance={modelOptions}
            settingLabel={gt`Default model`}
            {...(mixedModel
              ? {
                  triggerLabel: automaticModel
                    ? gt`Automatic (mixed)`
                    : gt({ context: "values differ across targets" })`Mixed`,
                }
              : {})}
            getModelDisabledReason={modelDisabledReason}
            onOpenProviderSetup={(instanceId) => {
              if (representative)
                void navigate({
                  to: "/settings/providers",
                  search: { environmentId: representative.environmentId, instanceId },
                });
            }}
            onInstanceModelChange={(instanceId, model) =>
              setModel(
                pickModelSelection(mixedModel ? null : selection, instanceId, model, entries),
              )
            }
            traits={
              mixedModel || presentation.providerNote || effortDisabledReason || !activeEntry
                ? null
                : {
                    provider: activeEntry.driverKind,
                    models: activeEntry.models,
                    modelOptions: selection.options ?? [],
                    onModelOptionsChange: (options) =>
                      setModel(
                        createModelSelection(selection.instanceId, selection.model, options),
                      ),
                  }
            }
          />
        ) : (
          <span className="text-body text-muted-foreground">
            {mixedModel
              ? gt({ context: "values differ across targets" })`Mixed`
              : gt`No providers available`}
          </span>
        )
      }
    />
  );
  const worthKnowingModelRow =
    settings.worthKnowingEnabled || mixedWorthKnowingEnabled ? (
      <SettingsRow
        serverScoped
        settingKeys={["worthKnowingModelSelection"]}
        mixed={mixedWorthKnowingModel}
        {...searchableSetting("worth-knowing-model")}
        description="Model that reads working threads for anything you might miss. A fast model is enough. Off uses each thread's own model."
        control={
          unavailable ? (
            <span className="text-body text-muted-foreground">No providers available</span>
          ) : (
            <div className="flex min-w-0 flex-wrap items-center justify-end gap-1.5">
              {(usesWorthKnowingModel || mixedWorthKnowingModel) && canUseWorthKnowingModel ? (
                <SettingsModelPicker
                  environmentId={representative?.environmentId ?? null}
                  activeInstanceId={worthKnowingSelection.instanceId}
                  model={worthKnowingSelection.model}
                  instanceEntries={worthKnowingEntries}
                  modelOptionsByInstance={worthKnowingModelOptions}
                  settingLabel="Worth knowing model"
                  {...(mixedWorthKnowingModel ? { triggerLabel: "Mixed" } : {})}
                  getModelDisabledReason={modelDisabledReason}
                  onInstanceModelChange={(instanceId, model) =>
                    setWorthKnowingModel(createModelSelection(instanceId, model))
                  }
                  traits={
                    usesWorthKnowingModel && !mixedWorthKnowingModel && worthKnowingEntry
                      ? {
                          provider: worthKnowingEntry.driverKind,
                          models: worthKnowingEntry.models,
                          modelOptions: worthKnowingSelection.options ?? [],
                          includePlanAgent: selectsPlanAgent(worthKnowingSelection.options),
                          onModelOptionsChange: (options) =>
                            setWorthKnowingModel(
                              createModelSelection(
                                worthKnowingSelection.instanceId,
                                worthKnowingSelection.model,
                                options,
                              ),
                            ),
                        }
                      : null
                  }
                />
              ) : null}
              <Switch
                mixed={mixedWorthKnowingModel}
                checked={mixedWorthKnowingModel ? false : usesWorthKnowingModel}
                disabled={!usesWorthKnowingModel && !canUseWorthKnowingModel}
                onCheckedChange={(checked) =>
                  setWorthKnowingModel(
                    checked
                      ? createModelSelection(
                          worthKnowingSelection.instanceId,
                          worthKnowingSelection.model,
                          worthKnowingSelection.options,
                        )
                      : null,
                  )
                }
                aria-label="Use a separate Worth knowing model"
              />
            </div>
          )
        }
      />
    ) : null;
  const workspaceRow = (
    <SettingsRow
      serverScoped
      settingKeys={["defaultThreadEnvMode"]}
      mixed={mixedWorkspace}
      id={searchableSetting("new-threads").id}
      title={gt`Workspace`}
      description={
        isProjectScope
          ? gt`Where new threads in this project start.`
          : gt`Where new threads start, unless overridden by the project or t3.json.`
      }
      resetAction={
        !isProjectScope && settings.defaultThreadEnvMode !== null ? (
          <SettingResetButton
            ariaLabel={gt`Reset default workspace to default`}
            onClick={() => updateSettings({ defaultThreadEnvMode: null })}
          />
        ) : null
      }
      control={
        <Select
          value={mixedWorkspace ? null : (effective?.defaultThreadEnvMode ?? null)}
          onValueChange={(value) => {
            if (value === "local" || value === "worktree")
              updateSettings({ defaultThreadEnvMode: value });
          }}
        >
          <SelectTrigger
            variant="well"
            size="compact"
            aria-label={gt`Default workspace`}
            leadingIcon={
              (effective?.defaultThreadEnvMode ?? null) === "worktree" && !mixedWorkspace ? (
                <FolderGit2Icon />
              ) : (
                <FolderIcon />
              )
            }
          >
            <SelectValue>
              {(value: string | null) =>
                value === "local" || value === "worktree"
                  ? resolveEnvModeLabel(value, m)
                  : unavailable
                    ? gt({ context: "setting value cannot be read" })`Unavailable`
                    : gt({ context: "values differ across targets" })`Mixed`
              }
            </SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            <SelectItem value="local">{resolveEnvModeLabel("local", m)}</SelectItem>
            <SelectItem value="worktree">{resolveEnvModeLabel("worktree", m)}</SelectItem>
          </SelectPopup>
        </Select>
      }
    />
  );

  const fallbackRow = !isProjectScope ? (
    <SettingsRow
      serverScoped
      settingKeys={["fallbackModelSelection"]}
      mixed={mixedFallback}
      {...searchableSetting("fallback-model")}
      description={gt`Used for new threads when the default model's provider is out of usage.`}
      resetAction={
        mixedFallback || settings.fallbackModelSelection !== null ? (
          <SettingResetButton
            ariaLabel={gt`Reset fallback model to default`}
            onClick={() => updateSettings({ fallbackModelSelection: null })}
          />
        ) : null
      }
      control={
        fallbackSelection ? (
          <SettingsModelPicker
            environmentId={representative?.environmentId ?? null}
            activeInstanceId={fallbackSelection.instanceId}
            model={fallbackSelection.model}
            traits={
              settings.fallbackModelSelection !== null && fallbackEntry && !mixedFallback
                ? {
                    provider: fallbackEntry.driverKind,
                    models: fallbackEntry.models,
                    modelOptions: fallbackSelection.options ?? [],
                    onModelOptionsChange: (options) =>
                      updateSettings({
                        fallbackModelSelection: createModelSelection(
                          fallbackSelection.instanceId,
                          fallbackSelection.model,
                          options,
                        ),
                      }),
                  }
                : null
            }
            instanceEntries={entries}
            modelOptionsByInstance={fallbackModelOptions}
            settingLabel={gt`Fallback model`}
            {...(mixedFallback
              ? { triggerLabel: gt({ context: "values differ across targets" })`Mixed` }
              : settings.fallbackModelSelection === null
                ? { triggerLabel: gt({ context: "no fallback model" })`None` }
                : {})}
            getModelDisabledReason={modelDisabledReason}
            onInstanceModelChange={(instanceId, model) => {
              const reason = modelDisabledReason(instanceId, model);
              if (reason) {
                toastManager.add({
                  type: "error",
                  title: gt`Fallback model not saved`,
                  description: reason,
                });
                return;
              }
              updateSettings({
                fallbackModelSelection: pickModelSelection(
                  mixedFallback ? null : settings.fallbackModelSelection,
                  instanceId,
                  model,
                  entries,
                ),
              });
            }}
          />
        ) : (
          <span className="text-body text-muted-foreground">
            <T>No providers available</T>
          </span>
        )
      }
    />
  ) : null;

  const permissionsRow = (
    <SettingsRow
      serverScoped
      settingKeys={["defaultRuntimeMode"]}
      mixed={mixedPermissions}
      {...searchableSetting("default-permissions")}
      description={
        isProjectScope
          ? gt`Permissions for new threads in this project.`
          : gt`Default permissions for new threads. Projects can override them.`
      }
      resetAction={
        settings.defaultRuntimeMode !== DEFAULT_SERVER_SETTINGS.defaultRuntimeMode ? (
          <SettingResetButton
            ariaLabel={gt`Reset default permissions to default`}
            onClick={() =>
              updateSettings({
                defaultRuntimeMode: DEFAULT_SERVER_SETTINGS.defaultRuntimeMode,
              })
            }
          />
        ) : null
      }
      control={
        <Select
          value={mixedPermissions ? null : settings.defaultRuntimeMode}
          onValueChange={(value) => {
            if (value) updateSettings({ defaultRuntimeMode: value });
          }}
        >
          <SelectTrigger
            variant="well"
            size="compact"
            aria-label={gt`Default permissions`}
            leadingIcon={mixedPermissions ? undefined : <PermissionIcon />}
          >
            <SelectValue>
              {mixedPermissions
                ? gt({ context: "values differ across targets" })`Mixed`
                : m(runtimeModeConfig[settings.defaultRuntimeMode].label)}
            </SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            {runtimeModeOptions.map((mode) => {
              const option = runtimeModeConfig[mode];
              const Icon = option.icon;
              const managedReason = firstManagedDenial(
                connectedEnvironments.map((environment) => environment.serverConfig?.managedPolicy),
                (policy) => managedRuntimeModeDenial(policy, mode, m),
              );
              return (
                <SelectItem
                  key={mode}
                  value={mode}
                  disabled={managedReason !== undefined}
                  className="min-w-64"
                >
                  <div className="grid gap-0.5">
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                      {m(option.label)}
                    </span>
                    <span className="text-meta leading-4 text-muted-foreground">
                      {managedReason ?? m(option.description)}
                    </span>
                  </div>
                </SelectItem>
              );
            })}
          </SelectPopup>
        </Select>
      }
    />
  );
  const autoPullRow = (
    <SettingsRow
      serverScoped
      settingKeys={["defaultAutoPull"]}
      mixed={mixedAutoPull}
      id="automatic-pull"
      title={gt`Automatically pull`}
      description={
        isProjectScope
          ? gt`Keep this project's default branch current when the checkout is clean.`
          : gt`Keep the default branch current when the checkout is clean.`
      }
      resetAction={
        settings.defaultAutoPull ? (
          <SettingResetButton
            ariaLabel={gt`Reset default automatic pull to default`}
            tooltip={gt`Reset automatic pull to off`}
            onClick={() => updateSettings({ defaultAutoPull: false })}
          />
        ) : null
      }
      control={
        <Switch
          aria-label={gt`Default automatic pull`}
          mixed={mixedAutoPull}
          checked={mixedAutoPull ? false : settings.defaultAutoPull}
          onCheckedChange={(enabled) => updateSettings({ defaultAutoPull: enabled })}
        />
      }
    />
  );
  const agentCreditsRow = (
    <SettingsRow
      serverScoped
      settingKeys={["removeAgentCreditsOnMerge"]}
      mixed={mixedAgentCredits}
      {...searchableSetting("remove-agent-credits-on-merge")}
      description={gt`Remove recognized agent credit lines from merge and squash messages on hosts that support it, keeping human co-authors. Includes auto-merge. Excludes merge queues, stack merges, and existing commits.`}
      resetAction={
        settings.removeAgentCreditsOnMerge ? (
          <SettingResetButton
            ariaLabel={gt`Reset agent credit removal to default`}
            tooltip={gt`Keep agent credits`}
            onClick={() => updateSettings({ removeAgentCreditsOnMerge: false })}
          />
        ) : null
      }
      control={
        <Switch
          aria-label={gt`Remove agent credits when merging`}
          mixed={mixedAgentCredits}
          checked={mixedAgentCredits ? false : settings.removeAgentCreditsOnMerge}
          onCheckedChange={(enabled) => updateSettings({ removeAgentCreditsOnMerge: enabled })}
        />
      }
    />
  );
  const mergeMethodRow = (
    <SettingsRow
      serverScoped
      settingKeys={["pullRequestMergeMethod"]}
      mixed={mixedMergeMethod}
      {...searchableSetting("pull-request-merge-method")}
      description={
        isProjectScope
          ? gt`Pull requests in this project start with this method.`
          : gt`Pull requests start with this method, or the one you used last.`
      }
      resetAction={
        settings.pullRequestMergeMethod !== null ? (
          <SettingResetButton
            ariaLabel={gt`Reset default merge method to default`}
            tooltip={gt`Reset to last selected`}
            onClick={() => updateSettings({ pullRequestMergeMethod: null })}
          />
        ) : null
      }
      control={
        <Select
          value={mixedMergeMethod ? null : (settings.pullRequestMergeMethod ?? "last")}
          onValueChange={(value) => {
            if (value === "last") updateSettings({ pullRequestMergeMethod: null });
            else if (value === "merge" || value === "squash" || value === "rebase")
              updateSettings({ pullRequestMergeMethod: value });
          }}
        >
          <SelectTrigger
            variant="well"
            size="compact"
            aria-label={gt`Default pull request merge method`}
            leadingIcon={<PullRequestGlyph.merged />}
          >
            <SelectValue>
              {(value: string | null) =>
                value === "merge" || value === "squash" || value === "rebase"
                  ? m(PULL_REQUEST_MERGE_METHOD_LABELS[value])
                  : value === "last"
                    ? gt`Last selected`
                    : gt({ context: "values differ across targets" })`Mixed`
              }
            </SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            <SelectItem value="last">
              <T>Last selected</T>
            </SelectItem>
            <SelectItem value="merge">{m(PULL_REQUEST_MERGE_METHOD_LABELS.merge)}</SelectItem>
            <SelectItem value="squash">{m(PULL_REQUEST_MERGE_METHOD_LABELS.squash)}</SelectItem>
            <SelectItem value="rebase">{m(PULL_REQUEST_MERGE_METHOD_LABELS.rebase)}</SelectItem>
          </SelectPopup>
        </Select>
      }
    />
  );
  const browserAccessRow = (
    <SettingsRow
      serverScoped
      settingKeys={["enableAgentBrowserAccess"]}
      mixed={mixedBrowser}
      id={searchableSetting("agent-browser-access").id}
      title={gt`Agent browser access`}
      description={
        isProjectScope
          ? gt`Allow agents in this project to use the shared browser.`
          : gt`Allow agents to use the shared browser. Projects can override it.`
      }
      resetAction={
        settings.enableAgentBrowserAccess !== DEFAULT_SERVER_SETTINGS.enableAgentBrowserAccess ? (
          <SettingResetButton
            ariaLabel={gt`Reset default browser access to default`}
            onClick={() =>
              updateSettings({
                enableAgentBrowserAccess: DEFAULT_SERVER_SETTINGS.enableAgentBrowserAccess,
              })
            }
          />
        ) : null
      }
      control={
        <Switch
          aria-label={gt`Agent browser access`}
          mixed={mixedBrowser}
          checked={mixedBrowser ? false : settings.enableAgentBrowserAccess}
          onCheckedChange={(enabled) => updateSettings({ enableAgentBrowserAccess: enabled })}
        />
      }
    />
  );

  const sectionHeading = subsection(
    category === "source-control" ? "source-control-defaults" : "project-defaults",
  );

  return (
    <SettingsSection
      {...sectionHeading}
      title={
        category === "project"
          ? gt({ context: "settings section, project defaults" })`Defaults`
          : sectionHeading.title
      }
    >
      {category === "project" ? (
        // The project page gathers every setting a project can override.
        <>
          {modelRow}
          {fallbackRow}
          {workspaceRow}
          {permissionsRow}
          {autoPullRow}
          {browserAccessRow}
          {mergeMethodRow}
          <WorktreeSubmodulesRow />
        </>
      ) : category === "general" ? (
        <>
          {modelRow}
          {fallbackRow}
          {worthKnowingModelRow}
          {permissionsRow}
          {workspaceRow}
        </>
      ) : (
        <>
          {isProjectScope
            ? accountTargets.map((candidate) => (
                <ProjectSourceControlAccountRow
                  key={candidate.environmentId}
                  environmentId={candidate.environmentId}
                  projectId={candidate.projectId}
                  environmentLabel={accountTargets.length > 1 ? candidate.label : null}
                />
              ))
            : null}
          {autoPullRow}
          {agentCreditsRow}
          {mergeMethodRow}
        </>
      )}
    </SettingsSection>
  );
}

export function WorktreeSubmodulesRow() {
  const searchableSetting = useSearchableSetting();
  const { scope, target, connectedEnvironments } = useSettingsScope();
  const gt = useGT();
  const m = useMessages();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const mixedSubmodules = useScopedSettingsMixed(["worktreeSubmodules"]);
  const isProjectScope = scope.kind === "project" || scope.kind === "checkout";
  const unavailable = connectedEnvironments.length === 0;
  const effective = target
    ? resolveProjectSettings(target.settings, null, null, null).settings
    : null;

  return (
    <SettingsRow
      serverScoped
      settingKeys={["worktreeSubmodules"]}
      mixed={mixedSubmodules}
      {...searchableSetting("worktree-submodules")}
      description={
        isProjectScope
          ? gt`How new worktrees in this project populate git submodules.`
          : gt`How new worktrees populate git submodules.`
      }
      resetAction={
        !isProjectScope && settings.worktreeSubmodules !== null ? (
          <SettingResetButton
            ariaLabel={gt`Reset worktree submodules to default`}
            onClick={() => updateSettings({ worktreeSubmodules: null })}
          />
        ) : null
      }
      control={
        <Select
          value={mixedSubmodules ? null : (effective?.worktreeSubmodules ?? null)}
          onValueChange={(value) => {
            if (isWorktreeSubmodules(value)) updateSettings({ worktreeSubmodules: value });
          }}
        >
          <SelectTrigger
            variant="well"
            size="compact"
            aria-label={gt`Worktree submodules`}
            leadingIcon={<GitBranchIcon />}
          >
            <SelectValue>
              {(value: string | null) =>
                isWorktreeSubmodules(value)
                  ? m(WORKTREE_SUBMODULES_LABELS[value])
                  : unavailable
                    ? gt({ context: "setting value cannot be read" })`Unavailable`
                    : gt({ context: "values differ across targets" })`Mixed`
              }
            </SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            {WORKTREE_SUBMODULES_OPTIONS.map((option) => (
              <SelectItem key={option} value={option}>
                {m(WORKTREE_SUBMODULES_LABELS[option])}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      }
    />
  );
}
