import {
  retriesKeptDictation,
  voiceInputBlocksSubmission,
  type VoiceInputState,
} from "@t3tools/client-runtime/voice-input";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { msg } from "gt-i18n";
import { useAtomValue } from "@effect/atom-react";
import { useEffect, useLayoutEffect, useRef } from "react";

import { useMessages } from "../../i18n/messages.ts";
import { useIsFocused } from "../../lib/screenState.ts";
import { chooseVoiceDestination } from "../../state/voice.ts";
import { openAppLink } from "../../navigation/rootNavigation.ts";
import { alert, confirmAlert, showAlert } from "../../ui/uikit.ts";
import { resolvePendingVoiceSend } from "../voice/voiceInputPresentation.ts";
import { prewarmVoiceDestination, voicePrewarmConnectionAtom } from "../../state/voice.ts";
import {
  globalVoiceSession,
  useGlobalVoiceInput,
  type VoiceInputTarget,
} from "../voice/voiceSession.ts";

const IDLE_STATE: VoiceInputState = { phase: "idle", error: null, errorAction: null };
const EMPTY_LEVELS: ReadonlyArray<number> = [];

export type Dictation = {
  readonly state: VoiceInputState;
  readonly isAvailable: boolean;
  readonly rawAudio: boolean;
  readonly levels: ReadonlyArray<number>;
  readonly start: () => void;
  /** `start` sends the kept recording again instead of recording a new one. */
  readonly canRetry: boolean;
  readonly stop: () => void;
  readonly cancel: () => void;
  /** A send tapped while dictating waits for the transcript. */
  readonly sendQueued: boolean;
  /** The queued send's transcript is in the draft; claim it with `takeQueuedSend`. */
  readonly sendReady: boolean;
  /** Stops recording and sends once the transcript is committed; false when it cannot queue. */
  readonly queueSend: () => boolean;
  readonly takeQueuedSend: () => boolean;
};

/**
 * Dictation into one draft, backed by the app-wide GlobalVoiceSession so recording and
 * transcription keep running if the user navigates away (with GlobalVoiceInputControl showing
 * the floating edge pill).
 */
export function useDictation(
  draft: VoiceInputTarget & {
    readonly disabled: boolean;
    readonly environmentId?: EnvironmentId;
  },
): Dictation {
  const m = useMessages();
  const global = useGlobalVoiceInput();
  const { disconnectedDestination } = global;
  const isFocused = useIsFocused();
  const draftRef = useRef(draft);
  useLayoutEffect(() => {
    draftRef.current = draft;
  });

  useEffect(() => {
    if (!isFocused) return;
    globalVoiceSession.setOwnerFocused(draft.ownerKey, true);
    return () => globalVoiceSession.setOwnerFocused(draft.ownerKey, false);
  }, [draft.ownerKey, isFocused]);

  const isOwner = global.ownerKey === draft.ownerKey;
  const state = isOwner ? global.state : IDLE_STATE;
  const recordsRawAudio = !!draft.recordingHandler && !retriesKeptDictation(global, draft.ownerKey);
  const isAvailable = global.isBusy
    ? isOwner
    : global.isAvailable || disconnectedDestination !== null || recordsRawAudio;
  const micVisible = global.isAvailable && isFocused && !draft.recordingHandler;
  const prewarmConnection = useAtomValue(voicePrewarmConnectionAtom);
  useEffect(() => {
    if (micVisible && prewarmConnection) prewarmVoiceDestination(prewarmConnection);
  }, [micVisible, prewarmConnection]);
  const pendingSend = global.pendingSend?.ownerKey === draft.ownerKey ? global.pendingSend : null;

  return {
    state,
    isAvailable,
    rawAudio: isOwner && global.rawAudio,
    levels: isOwner ? global.levels : EMPTY_LEVELS,
    start: () => {
      const captured = draftRef.current;
      const canStart = (current: typeof captured) => {
        const snapshot = globalVoiceSession.getSnapshot();
        return !(
          current.disabled ||
          current.ownerKey !== draft.ownerKey ||
          !snapshot.focusedOwners.has(current.ownerKey) ||
          voiceInputBlocksSubmission(snapshot.state)
        );
      };
      if (!canStart(captured)) return;
      // A kept recording is retried; choosing another place, as the alert suggests, would discard it.
      const retries = retriesKeptDictation(globalVoiceSession.getSnapshot(), captured.ownerKey);
      if (!captured.recordingHandler && disconnectedDestination !== null && !retries) {
        // Never another machine or this device: the person chose where their audio goes.
        void showAlert(
          m(msg`${{ environment: disconnectedDestination }} is not connected.`),
          m(msg("Reconnect it, or choose another place to transcribe in Voice settings.")),
          [{ title: m(msg("Cancel")), style: "cancel" }, { title: m(msg("Voice settings")) }],
        ).then((choice) => {
          if (choice === 1) openAppLink({ kind: "settings", screen: { name: "Voice" } });
        });
        return;
      }
      const startSession = () => {
        const current = draftRef.current;
        if (!canStart(current)) return;
        void globalVoiceSession.start(current);
      };
      if (global.isTranscriberAvailable || captured.recordingHandler) {
        startSession();
        return;
      }
      const preferred =
        global.serverVoiceOptions.find(
          (option) => option.environmentId === captured.environmentId && option.supportsLocal,
        ) ?? global.serverVoiceOptions.find((option) => option.supportsLocal);
      if (preferred) {
        void confirmAlert({
          title: m(msg`Send microphone audio to ${{ environment: preferred.label }}?`),
          message: m(
            msg`Finished recordings will be sent to ${{ destination: preferred.displayUrl ?? preferred.label }} for transcription. You can switch back to This device at any time.`,
          ),
          confirmTitle: m(msg("Use environment")),
        }).then(async (confirmed) => {
          if (!confirmed) return;
          try {
            await chooseVoiceDestination(preferred.environmentId);
          } catch {
            alert(
              m(msg("Could not save transcription choice")),
              m(
                msg(
                  "Dictation on an environment is off for this session. Save again before closing the app, or your previous choice may return when it restarts.",
                ),
              ),
            );
            return;
          }
          startSession();
        });
        return;
      }
      if (global.serverVoiceOptions.length > 0) {
        alert(
          m(msg("Voice")),
          m(msg("Choose a transcription provider in Settings → Voice to dictate on this device.")),
        );
      }
    },
    canRetry: state.hasRetainedRetry === true && isAvailable && !draft.disabled,
    stop: () => globalVoiceSession.stop(draft.ownerKey),
    cancel: () => globalVoiceSession.cancel(draft.ownerKey),
    sendQueued: pendingSend !== null,
    sendReady:
      pendingSend !== null &&
      resolvePendingVoiceSend(state.phase, pendingSend.committed) === "fire",
    queueSend: () => globalVoiceSession.queueSend(draft.ownerKey),
    takeQueuedSend: () => globalVoiceSession.takePendingSend(draft.ownerKey),
  };
}
