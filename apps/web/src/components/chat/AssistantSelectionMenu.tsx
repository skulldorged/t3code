import { useGT } from "gt-react";
import { MessagesSquareIcon, QuoteIcon, Volume2Icon } from "lucide-react";
import { Button } from "../ui/button";
import {
  use,
  type ComponentPropsWithRef,
  type KeyboardEvent,
  type MouseEventHandler,
  type Ref,
} from "react";
import { HiddenThreadContext } from "./backgroundThread";

export function AssistantSelectionMenu({
  ref,
  className = "fixed",
  onBlur,
  onKeyUp,
  citeButtonRef,
  tooLong,
  onCite,
  onAskInSideChat,
  onRead,
  dismiss,
}: Pick<ComponentPropsWithRef<"div">, "ref" | "className" | "onBlur" | "onKeyUp"> & {
  citeButtonRef?: Ref<HTMLButtonElement>;
  tooLong: boolean;
  onCite: MouseEventHandler<HTMLButtonElement> | undefined;
  onAskInSideChat: (() => void) | undefined;
  onRead?: (() => void) | undefined;
  dismiss: () => void;
}) {
  const hiddenThread = use(HiddenThreadContext);
  const gt = useGT();
  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    event.stopPropagation();
    if (event.key === "Escape" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      dismiss();
    }
  };
  const citeAction = onCite ? (
    <Button
      ref={citeButtonRef}
      type="button"
      size="xs"
      variant={onAskInSideChat || onRead ? "ghost" : "floating"}
      disabled={tooLong}
      data-assistant-cite-action={hiddenThread ? undefined : tooLong ? "disabled" : "enabled"}
      aria-label={tooLong ? gt`Selection is too long to cite` : gt`Cite selection in composer`}
      onPointerDown={onAskInSideChat || onRead ? undefined : (event) => event.preventDefault()}
      onClick={onCite}
      onKeyDown={onAskInSideChat || onRead ? undefined : handleKeyDown}
    >
      <QuoteIcon aria-hidden="true" className="size-3.5" />
      {tooLong
        ? gt`Shorten selection`
        : gt({ context: "verb, button that quotes the selected text" })`Cite`}
    </Button>
  ) : null;
  if (onCite && !onAskInSideChat && !onRead) {
    return (
      <div
        ref={ref}
        onBlur={onBlur}
        onKeyUp={onKeyUp}
        tabIndex={-1}
        className={`${className} z-50`}
      >
        {citeAction}
      </div>
    );
  }
  return (
    <div
      ref={ref}
      onBlur={onBlur}
      onKeyUp={onKeyUp}
      role="toolbar"
      data-assistant-selection-menu=""
      tabIndex={-1}
      aria-label={gt`Selection actions`}
      className={`${className} z-50 flex flex-wrap items-center gap-0.5 rounded-control surface-popover p-0.5`}
      onPointerDown={(event) => event.preventDefault()}
      onKeyDown={handleKeyDown}
    >
      {citeAction}
      {onCite && (onAskInSideChat || onRead) ? (
        <span aria-hidden="true" className="h-4 w-px shrink-0 bg-divider" />
      ) : null}
      {onAskInSideChat ? (
        <Button
          type="button"
          variant="ghost"
          size="xs"
          disabled={tooLong}
          onClick={onAskInSideChat}
        >
          <MessagesSquareIcon aria-hidden="true" className="size-3.5" />
          {gt`Ask in side chat`}
        </Button>
      ) : null}
      {onAskInSideChat && onRead ? (
        <span aria-hidden="true" className="h-4 w-px shrink-0 bg-divider" />
      ) : null}
      {onRead ? (
        <Button type="button" variant="ghost" size="xs" onClick={onRead}>
          <Volume2Icon aria-hidden="true" className="size-3.5" />
          {gt`Read from here`}
        </Button>
      ) : null}
    </div>
  );
}
