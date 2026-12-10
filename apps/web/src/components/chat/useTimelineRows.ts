import { useLocale, useMessages } from "gt-react";
import { useState } from "react";
import type { MessageResolver } from "../../i18n/messages";
import {
  computeStableMessagesTimelineRows,
  handoffRunsSignature,
  type MessagesTimelineRowsInput,
  sameRowsInput,
  deriveMessagesTimelineRowsWithState,
  type StableMessagesTimelineRowsState,
  type MessagesTimelineRow,
  applyWorkingWindow,
  applyBackgroundActivityGroups,
} from "./MessagesTimeline.logic";
import { visibleSwitchRunId, type HandoffTimelineRun } from "@t3tools/client-runtime/handoff";
import type { RunId } from "@t3tools/contracts";
import type { TimelineEntry } from "../../session-logic";
import { type SlashCommandCatalog } from "./timelineSlashCommands";
import { shallow } from "zustand/vanilla/shallow";

const EMPTY_TIMELINE_RUNS: ReadonlyArray<HandoffTimelineRun> = [];

function createHandoffRunsProjector() {
  let source: ReadonlyArray<HandoffTimelineRun> | null = null;
  let entries: ReadonlyArray<TimelineEntry> | null = null;
  let signature = "";
  let value: {
    readonly runs: ReadonlyArray<HandoffTimelineRun>;
    readonly shownRunIds: ReadonlySet<RunId>;
  } = { runs: EMPTY_TIMELINE_RUNS, shownRunIds: new Set<RunId>() };
  return (
    runs: ReadonlyArray<HandoffTimelineRun>,
    timelineEntries: ReadonlyArray<TimelineEntry>,
  ) => {
    if (source === runs && entries === timelineEntries) return value;
    const shownRunIds = new Set<RunId>();
    for (const entry of timelineEntries) {
      if (entry.kind !== "event" && entry.kind !== "message") continue;
      const runId = entry.projectedItem ? visibleSwitchRunId(entry.projectedItem.item) : null;
      if (runId !== null) shownRunIds.add(runId);
    }
    const nextSignature = handoffRunsSignature(runs, shownRunIds);
    if (nextSignature !== signature) {
      signature = nextSignature;
      value = {
        runs: runs.map(({ id, ordinal, providerInstanceId, modelSelection, status }) => ({
          id,
          ordinal,
          providerInstanceId,
          modelSelection,
          status,
        })),
        shownRunIds,
      };
    }
    source = runs;
    entries = timelineEntries;
    return value;
  };
}

export function useStableHandoffRuns(
  runs: ReadonlyArray<HandoffTimelineRun>,
  timelineEntries: ReadonlyArray<TimelineEntry>,
) {
  const [project] = useState(createHandoffRunsProjector);
  return project(runs, timelineEntries);
}

interface TimelineRowsEntry {
  readonly identity: string;
  readonly locale: string;
  readonly projection: ReturnType<typeof deriveMessagesTimelineRowsWithState>;
}

function createRowsProjector() {
  let current: TimelineRowsEntry | undefined;
  // Retain derived rows only while their exact timelineEntries array stays alive.
  const cachedByEntries = new WeakMap<
    MessagesTimelineRowsInput["timelineEntries"],
    TimelineRowsEntry
  >();
  return (
    identity: string,
    locale: string,
    input: MessagesTimelineRowsInput,
    resolve: MessageResolver,
  ) => {
    if (current?.identity !== identity) {
      if (current && current.projection.input.timelineEntries.length > 0) {
        cachedByEntries.set(current.projection.input.timelineEntries, current);
      }
      current = cachedByEntries.get(input.timelineEntries);
    }
    const previous =
      current?.identity === identity && current.locale === locale ? current.projection : null;
    if (previous && sameRowsInput(previous.input, input)) return previous.rows;
    const projection = deriveMessagesTimelineRowsWithState(input, previous, resolve);
    current = { identity, locale, projection };
    return projection.rows;
  };
}

/**
 * Rows derived from the previous projection of the same list, so a streamed
 * text update patches its message rows instead of deriving every row again.
 */
export function useIncrementalTimelineRows(
  identity: string,
  input: MessagesTimelineRowsInput,
): MessagesTimelineRow[] {
  // Keyed on the locale: without a GTProvider, useMessages() returns a new function every render.
  const locale = useLocale();
  const resolve = useMessages();
  const [project] = useState(createRowsProjector);
  return project(identity, locale, { ...input, locale }, resolve);
}

function sameStableRowsInput(a: StableTimelineRowsInput, b: StableTimelineRowsInput): boolean {
  const {
    expandedWorkGroupIds: previousGroups,
    pendingApprovalRequestIds: previousApprovals,
    childApprovalThreadIds: previousChildApprovals,
    ...previousInput
  } = a;
  const {
    expandedWorkGroupIds: nextGroups,
    pendingApprovalRequestIds: nextApprovals,
    childApprovalThreadIds: nextChildApprovals,
    ...nextInput
  } = b;
  return (
    shallow(previousGroups, nextGroups) &&
    shallow(previousApprovals, nextApprovals) &&
    shallow(previousChildApprovals, nextChildApprovals) &&
    shallow(previousInput, nextInput)
  );
}

function createStableRowsProjector() {
  let currentIdentity = "";
  let currentSource: MessagesTimelineRow[] | null = null;
  let currentInput: StableTimelineRowsInput | null = null;
  let currentStable: StableMessagesTimelineRowsState = { byId: new Map(), result: [] };
  let currentHoldAnswers = false;
  const cachedBySource = new WeakMap<
    MessagesTimelineRow[],
    {
      readonly identity: string;
      readonly input: StableTimelineRowsInput;
      readonly stable: StableMessagesTimelineRowsState;
      readonly holdAnswers: boolean;
    }
  >();
  return (
    rows: MessagesTimelineRow[],
    identity: string,
    input: StableTimelineRowsInput,
  ): MessagesTimelineRow[] => {
    if (
      currentIdentity === identity &&
      currentSource === rows &&
      currentInput !== null &&
      sameStableRowsInput(currentInput, input)
    ) {
      return currentStable.result;
    }
    if (currentIdentity !== identity) {
      if (currentSource && currentSource.length > 0 && currentInput !== null) {
        cachedBySource.set(currentSource, {
          identity: currentIdentity,
          input: currentInput,
          stable: currentStable,
          holdAnswers: currentHoldAnswers,
        });
      }
      const restored = cachedBySource.get(rows);
      if (restored && restored.identity === identity) {
        currentIdentity = identity;
        currentSource = rows;
        currentInput = restored.input;
        currentStable = restored.stable;
        currentHoldAnswers = restored.holdAnswers;
        if (sameStableRowsInput(restored.input, input)) {
          return currentStable.result;
        }
      }
    }
    const previous = currentIdentity === identity ? currentStable : { byId: new Map(), result: [] };
    // Labs fold off: the running turn streams in place and wake-ups keep their rows, like main.
    if (!input.turnWorkFold) {
      const stable = computeStableMessagesTimelineRows(rows, previous);
      currentIdentity = identity;
      currentSource = rows;
      currentInput = input;
      currentStable = stable;
      currentHoldAnswers = false;
      return stable.result;
    }
    const windowed = input.windowlessCitation
      ? rows
      : applyWorkingWindow(rows, input, input.workingHistoryKey);
    const visibleRows =
      input.activeFindEntryId !== null &&
      windowed.some(
        (row) =>
          row.kind === "working" &&
          (row.window?.items.some((item) => item.id === input.activeFindEntryId) ||
            row.window?.warnings.some((warning) => warning.id === input.activeFindEntryId)),
      )
        ? rows
        : windowed;
    // Read when the timeline changes, so returning to the end does not pull an answer from view.
    const holdAnswers =
      currentIdentity === identity && currentInput?.timelineEntries === input.timelineEntries
        ? currentHoldAnswers
        : !input.following;
    const groupedRows = applyBackgroundActivityGroups(
      visibleRows,
      { ...input, holdAnswers },
      previous.result,
    );
    const stable = computeStableMessagesTimelineRows(groupedRows, previous);
    currentIdentity = identity;
    currentSource = rows;
    currentInput = input;
    currentStable = stable;
    currentHoldAnswers = holdAnswers;
    return stable.result;
  };
}

export function useStableRows(
  rows: MessagesTimelineRow[],
  identity: string,
  input: StableTimelineRowsInput,
): MessagesTimelineRow[] {
  const [project] = useState(createStableRowsProjector);
  return project(rows, identity, input);
}

type StableTimelineRowsInput = Parameters<typeof applyBackgroundActivityGroups>[1] & {
  readonly pendingApprovalRequestIds: NonNullable<
    MessagesTimelineRowsInput["pendingApprovalRequestIds"]
  >;
  readonly childApprovalThreadIds: NonNullable<MessagesTimelineRowsInput["childApprovalThreadIds"]>;
  readonly isWorking: boolean;
  readonly runlessWorkActive: boolean;
  readonly toolCallVisibility: Exclude<MessagesTimelineRowsInput["toolCallVisibility"], undefined>;
  readonly revealedMessageId: Exclude<MessagesTimelineRowsInput["revealedMessageId"], undefined>;
  readonly workingHistoryKey: string | null;
  readonly windowlessCitation: boolean;
  readonly activeFindEntryId: string | null;
  readonly turnWorkFold: boolean;
  readonly following: boolean;
};

export function useTimelineSlashCommandCatalog(
  commands: SlashCommandCatalog["commands"],
  skills: SlashCommandCatalog["skills"],
): SlashCommandCatalog {
  // Projection only reads names; provider pushes must not invalidate streaming rows.
  const key = JSON.stringify([
    commands.map((command) => command.name),
    skills.map((skill) => skill.name),
  ]);
  const [state, setState] = useState({ key, catalog: { commands, skills } });
  if (state.key === key) return state.catalog;
  const catalog = { commands, skills };
  setState({ key, catalog });
  return catalog;
}
