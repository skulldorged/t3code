import { formatProviderSkillDisplayName } from "@t3tools/shared/inlineSkills";
import type { ComposerPathSearchTarget } from "@t3tools/client-runtime/state/threads";
import { resolveProviderSkillSourceKind } from "@t3tools/client-runtime/providerSkills";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { PullRequestContextMetadata } from "@t3tools/contracts/composerContext";
import type { EnvironmentMachineKind, ScopedThreadRef } from "@t3tools/contracts/environment";
import { PROVIDER_DISPLAY_NAMES } from "@t3tools/contracts/model";
import type { ProjectEntry } from "@t3tools/contracts/project";
import type { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProviderSkill, ServerProviderSlashCommand } from "@t3tools/contracts/server";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  BoxIcon,
  CornerDownLeftIcon,
  EraserIcon,
  GitForkIcon,
  KeyRoundIcon,
  MessageCircleQuestionIcon,
  MessagesSquareIcon,
  SearchXIcon,
  TerminalIcon,
  type LucideIcon,
  GiftIcon,
  ShipWheelIcon,
} from "lucide-react";
import { LegendList } from "@legendapp/list/react";
import { mSource, msg, useGT, useMessages } from "gt-react";
import {
  Children,
  createContext,
  memo,
  use,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
  type RefObject,
} from "react";
import { useStore } from "zustand";

import { type ComposerSlashCommand, type ComposerTriggerKind } from "../../composer-logic";
import { useNowMinute } from "../../hooks/useNowMinute";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import { useStableCallback } from "~/hooks/useStableCallback";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import type { MessageResolver } from "~/i18n/messages";
import { Badge } from "../ui/badge";
import {
  Command,
  CommandGroup,
  CommandGroupLabel,
  CommandItem,
  CommandList,
  CommandListHeading,
} from "../ui/command";
import { Kbd } from "../ui/kbd";
import { Spinner } from "../ui/spinner";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { PierreEntryIcon } from "./PierreEntryIcon";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import {
  type ComposerMenuHighlight,
  resolveComposerMenuActiveItemId,
  useComposerMenuActiveItemId,
} from "./composerMenuHighlight";
import { resolvePullRequestState } from "../pullRequest/pullRequestPresentation";

export type ComposerCommandItem = {
  readonly metadata?: string | undefined;
  readonly environmentLabel?: string | undefined;
} & (
  | {
      id: string;
      type: "path";
      path: string;
      pathKind: ProjectEntry["kind"];
      searchTarget: ComposerPathSearchTarget;
      label: string;
      description: string;
    }
  | {
      id: string;
      type: "slash-command";
      command: ComposerSlashCommand;
      label: string;
      description: string;
    }
  | {
      id: string;
      type: "provider-slash-command";
      provider: ProviderDriverKind;
      command: ServerProviderSlashCommand;
      label: string;
      description: string;
    }
  | {
      id: string;
      type: "skill";
      provider: ProviderDriverKind;
      skill: ServerProviderSkill;
      label: string;
      description: string;
    }
  | {
      id: string;
      type: "pull-request";
      pullRequest: PullRequestContextMetadata;
      label: string;
      description: string;
    }
  | {
      id: string;
      type: "thread";
      thread: ScopedThreadRef;
      updatedAt?: string | undefined;
      label: string;
      description: string;
    }
  | {
      id: string;
      type: "environment";
      environmentId: EnvironmentId;
      machine: EnvironmentMachineKind;
      label: string;
      description: string;
    }
  | {
      id: string;
      type: "model";
      instanceId: ProviderInstanceId;
      model: string;
      driverKind: ProviderDriverKind;
      providerDisplayName: string;
      acpRegistryAgentId: string | undefined;
      acpRegistryIconUrl: string | undefined;
      label: string;
      description: string;
      modelSearchText: string;
    }
);

export interface ComposerCommandGroup {
  readonly key: string;
  readonly label: string;
  readonly items: ComposerCommandItem[];
}

function providerLabel(provider: ProviderDriverKind, resolve: MessageResolver): string {
  return PROVIDER_DISPLAY_NAMES[provider] ?? resolve(msg("Provider"));
}

function composerCommandItemGroup(
  item: ComposerCommandItem,
  triggerKind: ComposerTriggerKind | null,
  resolve: MessageResolver,
): { key: string; label: string } {
  switch (item.type) {
    case "slash-command":
      return { key: "t3code", label: "T3 Code" };
    case "provider-slash-command":
      return { key: `provider:${item.provider}`, label: providerLabel(item.provider, resolve) };
    case "skill": {
      if (triggerKind === "slash-command") return { key: "skills", label: resolve(msg("Skills")) };
      // `$` groups skills by where they come from, which replaces the per-row source badge.
      const source = resolveProviderSkillSourceKind(item.skill);
      if (source === "personal") {
        return {
          key: "skills:personal",
          label: resolve(msg({ context: "skill source group" })`Personal`),
        };
      }
      if (source === "repo" || source === "project") {
        return {
          key: "skills:project",
          label: resolve(msg({ context: "skill source group" })`Project`),
        };
      }
      if (source === "app") return { key: "skills:app", label: resolve(msg("Plugins")) };
      return { key: `skills:${item.provider}`, label: providerLabel(item.provider, resolve) };
    }
    case "path":
      return { key: "paths", label: resolve(msg("Files and folders")) };
    case "pull-request":
      return { key: "pull-requests", label: resolve(msg("Pull requests")) };
    case "thread":
      return { key: "threads", label: resolve(msg("Threads")) };
    case "environment":
      return { key: "environments", label: resolve(msg("Machines")) };
    case "model":
      return { key: "models", label: resolve(msg("Models")) };
  }
}

export function groupComposerCommandItems(
  items: ReadonlyArray<ComposerCommandItem>,
  triggerKind: ComposerTriggerKind | null,
  resolve: MessageResolver = mSource,
): ComposerCommandGroup[] {
  const groups = new Map<string, { key: string; label: string; items: ComposerCommandItem[] }>();
  for (const item of items) {
    const group = composerCommandItemGroup(item, triggerKind, resolve);
    const existing = groups.get(group.key);
    if (existing) {
      existing.items.push(item);
    } else {
      groups.set(group.key, { ...group, items: [item] });
    }
  }
  const ordered = [...groups.values()];
  if (triggerKind === "path") {
    const order = ["threads", "environments", "paths"];
    ordered.sort((left, right) => order.indexOf(left.key) - order.indexOf(right.key));
  }
  return ordered;
}

const SLASH_COMMAND_ICONS: Record<ComposerSlashCommand, LucideIcon> = {
  model: BoxIcon,
  clear: EraserIcon,
  fork: GitForkIcon,
  secret: KeyRoundIcon,
  side: MessageCircleQuestionIcon,
  btw: MessageCircleQuestionIcon,
  wrapped: GiftIcon,
  captain: ShipWheelIcon,
};

// Mounting every row only gets slow well past this; below it, plain rows cost less than a list.
const MAX_PLAIN_ROWS = 50;

type VirtualRow =
  | { readonly kind: "heading"; readonly key: string; readonly label: string }
  | { readonly kind: "item"; readonly item: ComposerCommandItem };

/** Whether the highlighted row's description tooltip was closed. Only that row reads it. */
const DescriptionDismissedContext = createContext(false);

const HIDDEN_BY_MODAL = '[aria-hidden="true"], [inert]';

function isOwnFocusTarget(list: HTMLElement, listId: string, node: EventTarget | null) {
  return (
    node instanceof Element &&
    (list.contains(node) || node.closest(`[aria-controls="${CSS.escape(listId)}"]`) !== null)
  );
}

export const ComposerCommandMenu = memo(function ComposerCommandMenu(props: {
  listId: string;
  composerFormRef: RefObject<HTMLFormElement | null>;
  items: ComposerCommandItem[];
  resolvedTheme: "light" | "dark";
  isLoading: boolean;
  triggerKind: ComposerTriggerKind | null;
  emptyStateText?: string;
  highlight: ComposerMenuHighlight;
  searchKey: string | null;
  onSelect: (item: ComposerCommandItem) => void;
  onDismiss: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { highlight, searchKey } = props;
  const activeItemId = useComposerMenuActiveItemId(highlight, props.items, searchKey);
  const listRef = useRef<HTMLDivElement>(null);
  const groups = groupComposerCommandItems(props.items, props.triggerKind, m);
  // `#` lists threads right away, but pull requests come from the git host and can take
  // seconds. Hold their group open with a loading row so they don't silently pop in later.
  const pullRequestsPending =
    props.isLoading &&
    props.triggerKind === "pull-request" &&
    !groups.some((group) => group.key === "pull-requests");
  const [scrollElement, setScrollElement] = useState<HTMLElement | null>(null);
  const highlightScrollTopRef = useRef<number | null>(null);
  const pointerHighlightedItemIdRef = useRef<string | null>(null);
  const previousActiveItemIdRef = useRef(activeItemId);
  const previousListIdRef = useRef<string | null>(null);
  // A dismissal ends with its highlight, so coming back to the row opens the tooltip again.
  const [dismissedItemId, setDismissedItemId] = useState<string | null>(null);
  if (dismissedItemId !== null && dismissedItemId !== activeItemId) setDismissedItemId(null);
  const setDescriptionDismissed = useStableCallback((dismissed: boolean) =>
    setDismissedItemId(dismissed ? activeItemId : null),
  );

  const setHighlightedItem = (itemId: string | null) =>
    highlight.setState({ highlightedItemId: itemId, highlightedSearchKey: searchKey });
  const onPointerHighlight = (itemId: string) => {
    pointerHighlightedItemIdRef.current = itemId;
    setHighlightedItem(itemId);
  };

  const onRowHighlighted = (itemId: string, row: HTMLElement) => {
    const pointerHighlightedItemId = pointerHighlightedItemIdRef.current;
    pointerHighlightedItemIdRef.current = null;
    if (pointerHighlightedItemId !== itemId) row.scrollIntoView({ block: "nearest" });
    highlightScrollTopRef.current =
      row.closest('[data-slot="scroll-area-viewport"]')?.scrollTop ?? null;
  };

  // Passive so the editor has published aria-controls for the new highlight in its own layout effect.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a highlight that arrives while focus is elsewhere keeps its tooltip closed
  useEffect(() => {
    const list = listRef.current;
    const arrived =
      previousActiveItemIdRef.current === null || previousListIdRef.current !== props.listId;
    previousActiveItemIdRef.current = activeItemId;
    previousListIdRef.current = props.listId;
    if (!arrived || !activeItemId || !list) return;
    if (!isOwnFocusTarget(list, props.listId, list.ownerDocument.activeElement)) {
      setDescriptionDismissed(true);
    }
  }, [activeItemId, props.listId, setDescriptionDismissed]);

  const onOutsidePointerDown = useEffectEvent((event: PointerEvent) => {
    const path = event.composedPath();
    const list = listRef.current;
    const composerForm = props.composerFormRef.current;
    if ((list && path.includes(list)) || (composerForm && path.includes(composerForm))) return;
    props.onDismiss();
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes the portaled tooltip on modal/focus loss and dismisses the drawer on outside pointer down
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const doc = list.ownerDocument;
    const isOwn = (node: EventTarget | null) => isOwnFocusTarget(list, props.listId, node);
    const ac = new AbortController();
    const onPointerDown = (event: PointerEvent) => onOutsidePointerDown(event);
    const onFocusIn = (event: FocusEvent) => {
      if (!isOwn(event.target) || list.closest(HIDDEN_BY_MODAL)) return;
      const vp = list.querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]');
      if (!vp || vp.scrollTop === highlightScrollTopRef.current) setDescriptionDismissed(false);
    };
    const onFocusOut = (event: FocusEvent) => {
      if (isOwn(event.target) && !isOwn(event.relatedTarget)) setDescriptionDismissed(true);
    };
    const observer = new MutationObserver(() => {
      if (list.closest(HIDDEN_BY_MODAL)) setDescriptionDismissed(true);
    });
    observer.observe(doc.body, {
      subtree: true,
      attributes: true,
      attributeFilter: ["aria-hidden", "inert"],
    });
    doc.addEventListener("pointerdown", onPointerDown, { capture: true, signal: ac.signal });
    doc.addEventListener("focusin", onFocusIn, { capture: true, signal: ac.signal });
    doc.addEventListener("focusout", onFocusOut, { capture: true, signal: ac.signal });
    return () => {
      observer.disconnect();
      ac.abort();
    };
  }, [props.listId, setDescriptionDismissed]);

  const virtualized = props.items.length > MAX_PLAIN_ROWS;
  // The keyboard moves through `props.items`, so rows report their place there, whatever the grouping.
  const indexById = new Map(props.items.map((item, index) => [item.id, index] as const));
  // A virtualized list mounts only the rows near the viewport, so group labels become rows of it.
  const virtualRows: VirtualRow[] = virtualized
    ? groups.flatMap((group): VirtualRow[] => [
        { kind: "heading", key: group.key, label: group.label },
        ...group.items.map((item): VirtualRow => ({ kind: "item", item })),
      ])
    : [];
  const pinnedIndices = () =>
    [
      // aria-activedescendant names the highlighted row even when it is scrolled away.
      virtualRows.findIndex((row) => row.kind === "item" && row.item.id === activeItemId),
      // Badges make skill rows taller. One measured skill row gives the list the height of the rest.
      virtualRows.findIndex((row) => row.kind === "item" && row.item.type === "skill"),
    ].filter((index) => index >= 0);
  // Rows subscribe to the highlight themselves: a list row re-renders whenever this changes.
  const renderRow = ({ item, index }: { item: ComposerCommandItem; index: number }) => (
    <HighlightableMenuItem
      key={item.id}
      highlight={highlight}
      items={props.items}
      searchKey={searchKey}
      index={index}
      itemCount={props.items.length}
      optionId={composerSuggestionOptionId(props.listId, item.id)}
      item={item}
      triggerKind={props.triggerKind}
      resolvedTheme={props.resolvedTheme}
      onDescriptionDismissedChange={setDescriptionDismissed}
      onHighlighted={onRowHighlighted}
      onPointerHighlight={onPointerHighlight}
      onSelect={props.onSelect}
    />
  );
  const renderVirtualRow = ({ item: row }: { item: VirtualRow }) =>
    row.kind === "heading" ? (
      <CommandListHeading>{row.label}</CommandListHeading>
    ) : (
      renderRow({ item: row.item, index: indexById.get(row.item.id) ?? 0 })
    );

  return (
    <Command
      autoHighlight={false}
      mode="none"
      virtualized
      onItemHighlighted={(highlightedValue, { reason }) => {
        const itemId = typeof highlightedValue === "string" ? highlightedValue : null;
        if (reason === "pointer" && itemId !== null && itemId !== activeItemId) {
          onPointerHighlight(itemId);
          return;
        }
        pointerHighlightedItemIdRef.current = null;
        setHighlightedItem(itemId);
      }}
    >
      <ComposerMenuSurface
        ref={listRef}
        data-composer-command-menu="true"
        // Keep focus in the editor so a click anywhere in the menu leaves it open.
        onMouseDown={(event) => {
          event.preventDefault();
        }}
        onScrollCapture={(event) => {
          // Keeping the highlighted row in view must not close the tooltip it just opened.
          if (
            event.target instanceof HTMLElement &&
            event.target.scrollTop === highlightScrollTopRef.current
          ) {
            return;
          }
          setDescriptionDismissed(true);
        }}
      >
        {props.items.length > 0 ? (
          <CommandList
            id={props.listId}
            aria-label={
              props.triggerKind ? m(LISTBOX_LABEL_BY_TRIGGER[props.triggerKind]) : undefined
            }
            className="max-h-112 min-h-0"
          >
            <DescriptionDismissedContext value={dismissedItemId !== null}>
              {pullRequestsPending ? (
                <CommandGroup>
                  <CommandGroupLabel>{gt`Pull requests`}</CommandGroupLabel>
                  <div
                    role="status"
                    className="flex min-h-8 items-center gap-2 px-2 text-meta text-dim-foreground"
                  >
                    <Spinner aria-hidden className="size-[15px] shrink-0" />
                    <span className="min-w-0 truncate">{gt`Loading pull requests...`}</span>
                  </div>
                </CommandGroup>
              ) : null}
              {virtualized ? (
                <CommandGroup
                  ref={(node) =>
                    setScrollElement(
                      node?.closest<HTMLElement>('[data-slot="scroll-area-viewport"]') ?? null,
                    )
                  }
                >
                  <LegendList<VirtualRow>
                    scrollElement={scrollElement}
                    data={virtualRows}
                    keyExtractor={(row) =>
                      row.kind === "heading" ? `heading:${row.key}` : row.item.id
                    }
                    renderItem={renderVirtualRow}
                    extraData={renderVirtualRow}
                    getItemType={(row) =>
                      row.kind === "heading"
                        ? "heading"
                        : row.item.type === "skill"
                          ? "skill"
                          : "other"
                    }
                    estimatedItemSize={28}
                    alwaysRender={{ indices: pinnedIndices() }}
                  />
                </CommandGroup>
              ) : (
                groups.map((group) => (
                  <CommandGroup key={group.key}>
                    <CommandGroupLabel>{group.label}</CommandGroupLabel>
                    {group.items.map((item) =>
                      renderRow({ item, index: indexById.get(item.id) ?? 0 }),
                    )}
                  </CommandGroup>
                ))
              )}
            </DescriptionDismissedContext>
          </CommandList>
        ) : (
          // Nothing to list yet: the menu keeps its header and one row's height,
          // so searching and no-match read as states of the same list.
          <div className="p-2">
            {props.triggerKind ? (
              <div className="px-2 py-1.5 text-meta text-dim-foreground">
                {m(LISTBOX_LABEL_BY_TRIGGER[props.triggerKind])}
              </div>
            ) : null}
            <div
              role="status"
              data-composer-command-menu-empty={props.isLoading ? "loading" : "no-match"}
              className="flex min-h-8 items-center gap-2 px-2 text-meta text-dim-foreground"
            >
              {props.isLoading ? (
                <Spinner aria-hidden className="size-[15px] shrink-0" />
              ) : (
                <SearchXIcon aria-hidden className="size-[15px] shrink-0" />
              )}
              <span className="min-w-0 truncate">
                {props.isLoading
                  ? props.triggerKind === "skill" || props.triggerKind === "slash-command"
                    ? gt`Searching workspace skills...`
                    : props.triggerKind === "pull-request"
                      ? gt`Finding pull request...`
                      : gt`Searching workspace files...`
                  : (props.emptyStateText ??
                    (props.triggerKind === "skill"
                      ? gt`No skills found. Try / to browse provider commands.`
                      : props.triggerKind === "path"
                        ? gt`No matching files or folders.`
                        : gt`No matching command.`))}
              </span>
            </div>
          </div>
        )}
        <ComposerMenuFooter
          hints={
            props.items.length > 0
              ? [
                  {
                    keys: [
                      <>
                        <ArrowUpIcon />
                        <ArrowDownIcon />
                      </>,
                    ],
                    label: gt`Navigate`,
                  },
                  {
                    keys: [<CornerDownLeftIcon key="enter" />],
                    label: gt`Select`,
                  },
                  { keys: ["esc"], label: gt`Close` },
                ]
              : [{ keys: ["esc"], label: gt`Close` }]
          }
        />
      </ComposerMenuSurface>
    </Command>
  );
});

/** The floating popover the composer's menus share: 520px wide, above the composer. */
function ComposerMenuSurface({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "surface-popover kbd-in-popover flex min-h-0 w-full flex-col overflow-hidden rounded-card text-popover-foreground [--kbd-background:var(--kbd-fill)]",
        className,
      )}
      {...props}
    />
  );
}

/** Key hints under a hairline, one per action the open menu takes from the keyboard. */
function ComposerMenuFooter(props: {
  hints: ReadonlyArray<{ keys: ReadonlyArray<ReactNode>; label: string }>;
}) {
  return (
    <div
      data-slot="composer-menu-footer"
      className="mx-1.5 mb-1.5 flex shrink-0 items-center gap-3 border-t border-divider px-2.5 pt-2 pb-1 font-normal text-caption text-dim-foreground pointer-coarse:hidden"
    >
      {props.hints.map((hint) => (
        <span key={hint.label} className="inline-flex items-center gap-1.25">
          <span className="inline-flex items-center gap-0.5">
            {Children.map(hint.keys, (key) => (
              <Kbd size="sm">{key}</Kbd>
            ))}
          </span>
          {hint.label}
        </span>
      ))}
    </div>
  );
}

function ComposerCommandItemIcon(props: {
  item: ComposerCommandItem;
  resolvedTheme: "light" | "dark";
  isActive: boolean;
}) {
  const { item } = props;
  const iconClassName = cn(
    "size-[15px] shrink-0",
    props.isActive ? "text-foreground" : "text-muted-foreground",
  );
  switch (item.type) {
    case "path":
      return (
        <PierreEntryIcon
          pathValue={item.path}
          kind={item.pathKind}
          theme={props.resolvedTheme}
          className="size-[15px]"
        />
      );
    case "pull-request": {
      const presentation = resolvePullRequestState(item.pullRequest);
      return (
        <presentation.Icon
          role="img"
          aria-label={presentation.label}
          className={cn("size-[15px] shrink-0", presentation.toneClassName)}
        />
      );
    }
    case "thread":
      return <MessagesSquareIcon aria-hidden="true" className={iconClassName} />;
    case "environment":
      return (
        <EnvironmentMachineIcon kind={item.machine} aria-hidden="true" className={iconClassName} />
      );
    case "slash-command": {
      const Icon = SLASH_COMMAND_ICONS[item.command];
      return <Icon aria-hidden="true" className={iconClassName} />;
    }
    case "provider-slash-command":
      return <TerminalIcon aria-hidden="true" className={iconClassName} />;
    case "skill":
      return <BoxIcon aria-hidden="true" className={iconClassName} />;
    case "model":
      return (
        <ProviderInstanceIcon
          driverKind={item.driverKind}
          displayName={item.providerDisplayName}
          acpRegistryAgentId={item.acpRegistryAgentId}
          acpRegistryIconUrl={item.acpRegistryIconUrl}
          className="size-[15px] shrink-0"
          iconClassName="size-[15px]"
        />
      );
  }
}

const DESCRIPTION_CLASS_NAME =
  "min-w-0 max-w-full flex-1 truncate text-left font-normal text-dim-foreground text-meta";

function HighlightableMenuItem({
  highlight,
  items,
  searchKey,
  ...row
}: Omit<ComponentProps<typeof ComposerCommandMenuItem>, "isActive"> & {
  highlight: ComposerMenuHighlight;
  items: ReadonlyArray<ComposerCommandItem>;
  searchKey: string | null;
}) {
  const isActive = useStore(
    highlight,
    (state) =>
      // Only the picked row or the first can be active, so the others skip searching the list.
      (row.index === 0 || state.highlightedItemId === row.item.id) &&
      resolveComposerMenuActiveItemId({ items, currentSearchKey: searchKey, ...state }) ===
        row.item.id,
  );
  return <ComposerCommandMenuItem {...row} isActive={isActive} />;
}

const ComposerCommandMenuItem = memo(function ComposerCommandMenuItem(props: {
  index: number;
  itemCount: number;
  optionId: string;
  item: ComposerCommandItem;
  triggerKind: ComposerTriggerKind | null;
  resolvedTheme: "light" | "dark";
  isActive: boolean;
  onDescriptionDismissedChange: (dismissed: boolean) => void;
  onHighlighted: (itemId: string, row: HTMLElement) => void;
  onPointerHighlight: (itemId: string) => void;
  onSelect: (item: ComposerCommandItem) => void;
}) {
  const m = useMessages();
  const isSlashSkill =
    props.triggerKind === "slash-command" && props.item.type === "skill" ? props.item.skill : null;
  const pullRequestPresentation =
    props.item.type === "pull-request" ? resolvePullRequestState(props.item.pullRequest, m) : null;
  const rowRef = useRef<HTMLDivElement>(null);
  const onHighlighted = useEffectEvent(props.onHighlighted);
  // The list can mount and highlight a far row in one commit, and only then measure and place it.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the highlighted row's DOM node into view
  useLayoutEffect(() => {
    const row = rowRef.current;
    if (props.isActive && row) queueMicrotask(() => onHighlighted(props.item.id, row));
  }, [props.isActive, props.item.id]);

  return (
    <CommandItem
      ref={rowRef}
      render={<div id={props.optionId} />}
      index={props.index}
      // A long list mounts only the rows near the viewport, so the browser cannot count the set itself.
      aria-posinset={props.index + 1}
      aria-setsize={props.itemCount}
      aria-selected={props.isActive}
      value={props.item.id}
      data-composer-item-id={props.item.id}
      active={props.isActive}
      onMouseMove={() => {
        if (!props.isActive) props.onPointerHighlight(props.item.id);
      }}
      onMouseEnter={() => {
        if (props.isActive) props.onDescriptionDismissedChange(false);
      }}
      onMouseLeave={() => {
        if (props.isActive) props.onDescriptionDismissedChange(true);
      }}
      onClick={() => {
        props.onSelect(props.item);
      }}
    >
      <ComposerCommandItemIcon
        item={props.item}
        resolvedTheme={props.resolvedTheme}
        isActive={props.isActive}
      />
      <span className="flex min-w-0 flex-1 flex-col items-start gap-0.5">
        <span
          className={cn(
            "min-w-0 max-w-full truncate text-label",
            props.item.type === "pull-request" ||
              (props.triggerKind === "slash-command" && !isSlashSkill)
              ? "font-mono text-meta [--type-meta:0.78125rem]"
              : "font-sans",
          )}
        >
          {isSlashSkill ? (
            <>
              <span className="text-secondary-label">/skill:</span>
              {formatProviderSkillDisplayName(isSlashSkill)}
            </>
          ) : (
            props.item.label
          )}
        </span>
        <ItemDescription item={props.item} isActive={props.isActive} />
      </span>

      {props.item.type === "thread" && props.item.updatedAt ? (
        <ComposerThreadAge updatedAt={props.item.updatedAt} />
      ) : props.item.metadata ? (
        <span className="shrink-0 text-meta text-dim-foreground">{props.item.metadata}</span>
      ) : null}
      {pullRequestPresentation ? (
        <Badge
          variant={
            props.item.type === "pull-request" &&
            props.item.pullRequest.state === "open" &&
            !props.item.pullRequest.isDraft
              ? "success"
              : "secondary"
          }
        >
          {pullRequestPresentation.label}
        </Badge>
      ) : props.isActive ? (
        <Kbd size="sm" aria-hidden="true">
          <CornerDownLeftIcon />
        </Kbd>
      ) : null}
    </CommandItem>
  );
});

function ComposerThreadAge({ updatedAt }: { updatedAt: string }) {
  const m = useMessages();
  const nowMinute = useNowMinute();
  return (
    <span className="shrink-0 text-meta text-dim-foreground">
      {formatRelativeTimeLabel(updatedAt, m, Date.parse(`${nowMinute}:00.000Z`))}
    </span>
  );
}

/** Only the highlighted row can open a tooltip, so the others mount none once theirs has faded out. */
function ItemDescription({ item, isActive }: { item: ComposerCommandItem; isActive: boolean }) {
  // Read conditionally: a dismissal must not re-render the other rows.
  const dismissed = isActive && use(DescriptionDismissedContext);
  const descriptionRef = useRef<HTMLSpanElement>(null);
  const [truncated, setTruncated] = useState(false);
  const [popupMounted, setPopupMounted] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the rendered description so only cut-off text gets a tooltip
  useLayoutEffect(() => {
    const description = descriptionRef.current;
    if (!isActive || !description) {
      // A tooltip that mounts already open skips its fade and slides in from the window's corner.
      setTruncated(false);
      return;
    }
    const measure = () => setTruncated(description.scrollWidth > description.clientWidth);
    measure();
    return observeResize(description, measure);
  }, [isActive]);

  const open = isActive && truncated && !dismissed;
  if (open && !popupMounted) setPopupMounted(true);

  const spanProps = {
    dir: item.type === "path" ? "ltr" : "auto",
    className: DESCRIPTION_CLASS_NAME,
  } as const;
  const content = (
    <>
      {item.description}
      {item.environmentLabel ? <span className="block">{item.environmentLabel}</span> : null}
    </>
  );
  if ((!isActive && !popupMounted) || item.description.length === 0) {
    return <span {...spanProps}>{content}</span>;
  }
  return (
    <Tooltip
      open={open}
      onOpenChangeComplete={(opened) => {
        if (!opened) setPopupMounted(false);
      }}
    >
      <TooltipTrigger tabIndex={-1} render={<span ref={descriptionRef} {...spanProps} />}>
        {content}
      </TooltipTrigger>
      <TooltipPopup dir={item.type === "path" ? "ltr" : undefined}>{item.description}</TooltipPopup>
    </Tooltip>
  );
}

export function composerSuggestionOptionId(listId: string, itemId: string): string {
  // JSON escapes lone UTF-16 surrogates before URI encoding without losing identity.
  return `${listId}-${encodeURIComponent(JSON.stringify(itemId))}`;
}

const LISTBOX_LABEL_BY_TRIGGER: Record<ComposerTriggerKind, string> = {
  path: msg("Files and folders"),
  "pull-request": msg("Pull requests and threads"),
  "slash-command": msg("Commands"),
  skill: msg("Skills"),
};
