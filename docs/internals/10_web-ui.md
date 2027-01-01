# Web UI

## Primitives

Use [shared controls](../../apps/web/src/components/ui) through their `variant` and `size` props
(e.g. `<Button variant="destructive">` for a delete action).
Put layout classes on the parent. Never restyle a primitive or imitate it with a raw control.
Add reusable variants to the primitive and keep feature-specific treatments in the feature.
Raw elements suit distinct behavior or geometry such as tabs, resize handles and editor surfaces.

## Styles

Use Tailwind on the owning component. Reserve inline styles for runtime values and global CSS
for what classes cannot reach, such as generated Markdown, shadow roots, animation definitions,
theme variables and browser or Electron integration. Use `@variant dark` and `@variant light`.

## Text direction

Names, titles and comments can be right to left in any interface language. `truncate`,
`line-clamp-*`, tooltips, `Input` and `Textarea` already follow the first letter of their text, so a
call site is readable without a `dir`. Code and monospace text stay left to right.

- Set `dir="ltr"` on a path, file name, command or branch that is not monospace, in a field (a
  search over them too) or cut off on screen. Otherwise a right-to-left folder name moves the file
  name in front of it.
- Set `dir="auto"` on cut-off text that people or agents write. The default is only a fallback
  there: on right-to-left text Safari draws its ellipsis over the first letters. A file name alone in
  a narrow spot, such as a tab, also uses `auto`, or its first word is what gets cut. A wrapped
  tooltip has no ellipsis and needs nothing, nor do `Input` and `Textarea`.

Set `dir={textDirection(text)}` where the first letter is a poor guide or the default does not reach:

- Thread, issue and pull request titles, which often open with an English term. `textDirection` goes
  by most of the words.
- A name inside a longer line, as in "project · machine". Wrap it in `<bdi>` so it cannot reorder
  the text around it.
- Prose that wraps without a clamp.

A `dir` on the element or an ancestor below `<body>` turns the default off; `Input`, `Textarea` and
`TooltipPopup` only look at their own. A field's own side padding flips with its text, so space
reserved for an icon beside it uses `pl`/`pr`, not `ps`/`pe`.

## Composition

Compose existing controls. Turn repeated markup and styling into shared variants or slots.
For composer notices use [ComposerBanner](../../apps/web/src/components/chat/ComposerBanner.tsx).
Its slots own styles, merge `className` with `cn` and spread remaining props. `Root` takes variant
and density. Slots that need a control render `Button`.
[ComposerBannerStack](../../apps/web/src/components/chat/ComposerBannerStack.tsx) owns priority,
expansion and dismissal transitions. Put buttons like Retry in the stack item's `actions`.
Pass `onDismiss` and `dismissLabel` for a labeled `ComposerBanner.Dismiss` button.

## Building or porting UI

Compose before you style. In order: a `components/ui` export with a `variant` and `size`; a
feature slot set such as `SettingsSection`/`SettingsRow`, `ComposerBanner` or `ComposerControl`;
only then your own markup. Check the result on `/design-system` and under two surface styles from
the Appearance settings.

- Text takes a role (`<Text variant tone>`, or `text-title` … `text-micro`). Status is
  `StatusDot`, counts are `Badge`.
- A look that belongs to one feature stays in that feature's component. Never add a feature's
  variant to `components/ui` to pass lint; `t3code/no-new-ui-variants` names every new one.

### Surfaces

The surface styles repaint the `surface-*` utilities in [`index.css`](../../apps/web/src/index.css);
they can't repaint `bg-card border rounded-lg`. `t3code/no-raw-surface` flags those ingredients.

- A block is `surface-card rounded-card`; an opaque part inside a panel `surface-card-fill`; a
  panel `surface-panel`; a raised control `surface-raised`; an inset field `surface-well`; a tinted
  notice `surface-tint` or `Alert`; an overlay `surface-popover` or `surface-floating`.
- Radius is a token: `rounded-card`, `rounded-row`, `rounded-item`, `rounded-control`,
  `rounded-badge`, `rounded-kbd`, `rounded-pane`, or `rounded-full`.
- Shadows come from the surface, or `shadow-dialog` and `shadow-composer`. A divider is `border-t`
  or `border-b` with `border-divider`.

### Theme tokens

Token rules in `index.css` sit in three cascade layers after Tailwind's: `palette` (a theme's
colors), `roles` (contrast tiers derived from them) and `material` (surface styles). A later layer
wins on the same element whatever the specificity, so a surface style never needs `!important` to
beat a theme. A theme's recipe goes in `palette`, a derived tier in `roles`, a style's recipe in
`material`. Unlayered rules beat all three, so a component override stays unlayered, and so does
theme CSS a user imports. A component token that a theme or style must still replace goes in
`palette`, as in [`settingsShell.css`](../../apps/web/src/components/settings/settingsShell.css).

Colored labels (`text-primary`, `text-destructive` and the status `text-*-foreground` colors) clamp
their lightness in their `--text-color-*` keys, so fills and borders keep the theme's color: below
`--text-ceiling` in light, above `--text-floor` in dark. Hand-written CSS that colors a label, such
as a shadow root's, reads the `--text-color-*` key; `--color-*` is the unclamped fill color.
A surface that lifts off the canvas raises the floor instead of re-declaring the colors.

## Handlers in large components

V8 gives every closure created in one render a single shared scope. A memoized handler keeps
the scope of the render that created it, and that scope holds the other memoized values of that
render. When handlers in one component change at different times, each keeps an older scope that
holds older handlers, and old renders, with their server config and thread data, stay in memory
for as long as the component is mounted. React Compiler's memoized closures do the same.

In large, long-lived components such as `ChatView` and `ChatComposer`, write handlers as plain
functions and wrap them with [`useStableCallback`](../../apps/web/src/hooks/useStableCallback.ts)
only where they leave the component: props, hook dependency arrays, and effect or memo bodies.
Calls inside the component keep the plain function, so work that resumes after an `await` still
acts on the render it started in. A function that a child calls during render, or after an
`await`, comes from a module-level factory memoized on its inputs, so its closure keeps only
those inputs.

## Thread pop-out windows

[ThreadPopoutHost](../../apps/web/src/components/ThreadPopoutHost.tsx) portals a thread into an
empty desktop window. Keep one React tree so connections, drafts and pending sends stay shared.
Leave a placeholder in the main window. Each thread gets one editor, terminal view and panel.
Keep main-window background throttling off while a pop-out is open. Otherwise Chromium can
freeze every pop-out when the main page is covered. Browsers offer no equivalent control.

- Pin a pop-out to its thread. Side chats leave panels to their parent. Pop-outs hide but retain
  tabs for other conversations. Check `isThreadPoppedOut()` before opening such a tab and open
  the conversation's own page when hidden.
- Call [`resolveThreadOpenRoute(threadRef, thread, fromPopout)`](../../apps/web/src/lib/sideChatPane.ts)
  with the click origin. Focus can change. The helper checks which windows are open. Side chats
  open as tabs unless the parent is popped out or a pop-out links to a side chat with its own window.
- The URL belongs to the main window. A pop-out's router raises the destination window, falling
  back to the main one. Keep local quotes in `threadPopoutStore`. From either origin,
  `openAssistantCitation` sends a quote to its thread's window without navigating the source.

The code runs in one window and the nodes live in another, so:

- The pop-out's document makes its nodes with the main document's `createElement` and similar
  methods, so nodes that React or a library makes stay instances of the main window's `Element`, and
  `instanceof` checks keep working. Markup parsed from `innerHTML` and events do not: a key pressed
  in a pop-out is a `KeyboardEvent` of that window. Key routing uses `isElementOfAnyWindow()`.
  A shadow root can lose its class too: Chromium may collect its JavaScript object and recreate it
  as the pop-out's `ShadowRoot`. Check roots with `isShadowRootOfAnyWindow()`.
- The globals `window` and `document` are the main window's. Code a pop-out can show reads sizes,
  selection, focus and listeners from `useOwnerWindow()` or from an element's `ownerDocument`.
  A shortcut scope a pop-out registers passes its window as `view`.
- A `ResizeObserver` made by the main window reports a pop-out's resize only when the main window
  next draws, which an idle one never does. `observeResize()` uses the element's own window.
- A plain `requestAnimationFrame` waits for the main window too, and a Wayland compositor sends a
  hidden window no frames, even with throttling off. Request frames from the owner window, and
  cancel them there: handles are per window.
- Two chats are mounted at once, each for a different checkout. A listener on the global `window`
  in code both can show makes a key in the main window act on the pop-out's thread. Listen on the
  owner window. A pop-out is not a background thread (`BackgroundThreadContext`): it is in the
  front of its own window.
- State that was one-per-app is one-per-window where a window acts on it: thread find, area focus
  (`workspaceFocus`) and the preview action bus.
- Every portal mounts in `usePortalContainer()`. The `components/ui` popups already do. A bare
  `createPortal(…, document.body)` opens in the main window.
- Toasts draw in the last active window if that window also holds any anchor. Root dialogs
  use `DialogWindow` to stay in the window that opened them and cancel when it closes.
  Each window hosts its own confirmation queue. A terminal close passes its window explicitly
  because focus can move while the app reads settings.
- `openThreadPopout` loads `ChatView` before it lists the window, and the host mounts it without
  `Suspense`. React can delay committing a suspended tree, and
  Tiptap destroys an editor that is not committed right after its first render. A lazy chat
  crashed the composer on the first pop-out of each launch.
- A desktop-hosted browser page is a webview in the main document, and Electron destroys a
  webview that moves. `BrowserSurfaceSlot` does not present it in a pop-out; it offers the way
  back instead.

## React Compiler

Every component and hook in `apps/web/src` must compile. Reading refs during render or setting
state in an effect can silently disable optimization for the whole function.
[The coverage test](../../apps/web/src/reactCompilerCoverage.test.ts) catches skips lint misses.

- Do not use manual `useMemo`, `useCallback` or `"use memo"`. If plain calls use a value on both sides
  of a hook, the compiler can withhold its cache. Move plain uses before the hook or inline the helper.
- A `use*` function without a hook caches nothing. Let a derived-value hook read its source hook.
- `try` with `finally` and `throw` inside `try` can cause bailouts. Atom commands resolve to results,
  so cleanup can usually follow the `await`.
- Keep [large-component handlers](#handlers-in-large-components) stable where they leave the component.

## Lint ceilings

`t3code/no-raw-type-classes`, `t3code/no-styled-raw-controls`, `t3code/no-raw-surface` and
`t3code/no-new-ui-variants` freeze existing debt per file in
[`lint-ceilings.json`](../../lint-ceilings.json). A file's count must equal its ceiling, and a
`components/ui` file's variants must match its list, so headroom can't hide a new occurrence. After
you remove occurrences, merge main, or cherry-pick, run `vp run lint:ceilings`: it lowers each
entry to the file's count and deletes it at zero. It never raises an entry or adds a file or
variant, so a file over its ceiling, or one missing from the table, has to be fixed. Don't edit the
table by hand.

`vp run check:changed` runs `vp run lint:ceilings --check`, which compares the table with the last
pushed one (the parents of the commits no remote has) and fails on a raise or a new entry. CI's
shallow checkout can't make that comparison, so there only review catches a raise.
