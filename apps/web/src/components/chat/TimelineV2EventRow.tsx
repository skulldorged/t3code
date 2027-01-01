import { type TimelineRow, TimelineRowCtx } from "./timelineRowContext";
import { WorkLogBlock } from "./WorkLog";
import { useGT } from "gt-react";
import { ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import { memo, use } from "react";
import { FeedbackRequestCard } from "./FeedbackRequestCard";
import { V2LifecycleRow } from "./V2LifecycleRow";
import { HandoffRequestCard } from "./HandoffRequestCard";
import { LinkRequestCard } from "./LinkRequestCard";
import { SecretRequestCard } from "./SecretRequestCard";
import { Button } from "../ui/button";

export function V2EventTimelineRow({ row }: { row: Extract<TimelineRow, { kind: "event" }> }) {
  const ctx = use(TimelineRowCtx);
  const { item } = row.projectedItem;
  // Without a thread behind the view, as on a guest page, its requests are answered elsewhere.
  const visibility = ctx.threadRef === null ? "inherited" : row.projectedItem.visibility;
  const retryRunId =
    visibility === "local" &&
    item.type === "run_interrupt_result" &&
    item.runId !== null &&
    ctx.retryableWorkspacePreparationRunIds.has(item.runId)
      ? item.runId
      : null;
  if (item.type === "subagent") {
    return (
      <WorkLogBlock continues={row.continuesWorkLog} precedesPrompt={row.precedesPrompt}>
        <V2SubagentGroup key={`${ctx.routeThreadKey}:${row.id}`} row={row} />
      </WorkLogBlock>
    );
  }
  if (item.type === "secret_request") {
    return (
      <SecretRequestCard
        environmentId={ctx.activeThreadEnvironmentId}
        item={item}
        visibility={visibility}
      />
    );
  }
  if (item.type === "feedback_request") {
    return (
      <FeedbackRequestCard
        environmentId={ctx.activeThreadEnvironmentId}
        item={item}
        visibility={visibility}
      />
    );
  }
  if (item.type === "handoff_request") {
    return (
      <HandoffRequestCard
        environmentId={ctx.activeThreadEnvironmentId}
        item={item}
        visibility={visibility}
      />
    );
  }
  if (item.type === "link_request") {
    return (
      <LinkRequestCard
        environmentId={ctx.activeThreadEnvironmentId}
        item={item}
        visibility={visibility}
      />
    );
  }
  const lifecycleRow = (
    <V2LifecycleRow
      environmentId={ctx.activeThreadEnvironmentId}
      item={item}
      resourceSummary={row.resourceSummary}
      stoppedBy={row.stoppedBy}
      onOpenThread={ctx.onOpenThread}
      onRetryWorkspacePreparation={
        retryRunId === null ? undefined : () => ctx.onRetryWorkspacePreparation?.(retryRunId)
      }
    />
  );
  return item.type === "run_interrupt_result" ? (
    <WorkLogBlock continues={row.continuesWorkLog} precedesPrompt={row.precedesPrompt}>
      {lifecycleRow}
    </WorkLogBlock>
  ) : (
    lifecycleRow
  );
}

/** Subagents in a turn: one row each on the tool rows' rhythm, in the order they were started. */
export const V2SubagentGroup = memo(function V2SubagentGroup({
  row,
}: {
  row: Extract<TimelineRow, { kind: "event" }>;
}) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const disclosure = row.agentDisclosure;
  const Chevron = disclosure?.expanded ? ChevronUpIcon : ChevronDownIcon;
  return (
    <>
      {(row.subagents ?? [row.projectedItem]).map(({ item }) =>
        item.type === "subagent" ? (
          <V2LifecycleRow
            environmentId={ctx.activeThreadEnvironmentId}
            key={item.id}
            item={item}
            onOpenThread={ctx.onOpenThread}
          />
        ) : null,
      )}
      {disclosure ? (
        <Button
          size="chip"
          variant="ghost-muted"
          aria-expanded={disclosure.expanded}
          data-scroll-anchor-ignore
          onClick={() => ctx.onToggleWorkGroup(disclosure.groupId, row.id)}
          className="ms-6"
        >
          {disclosure.expanded ? gt`Show less` : gt`Show ${{ count: disclosure.count }} more`}
          <Chevron aria-hidden />
        </Button>
      ) : null}
    </>
  );
});
