// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date, effecttsgo/global-json-in-effect -- follows are small files beside the jobs.
// Fork: a t3_run job that outlasts its call wakes the thread that started it
// when it ends, here or on a linked machine. Each follow is a file until its
// notice is posted, so a follow outlives a restart of either machine, and a
// machine that is asleep is waited on, backing off.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import {
  CommandId,
  type EnvironmentId,
  MessageId,
  type RunId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import {
  OrchestratorMcpEnvironmentTarget,
  OrchestratorMcpFailure,
} from "@t3tools/contracts/orchestratorMcp";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import { Tool } from "effect/ai";

import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import type * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as PeerForwarding from "../peer/PeerForwarding.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";
import { forkParked } from "../serverActivation.ts";
import * as CommandJobs from "./CommandJobs.ts";

/** How much of the output's end a notice carries. */
const NOTICE_TAIL_BYTES = 3_000;
/** One wait on a job there; t3_run_output waits at most this long. */
const REMOTE_WAIT_SECONDS = 45;
const LOCAL_WAIT = Duration.minutes(10);
const RETRY = Schedule.exponential(Duration.seconds(5)).pipe(
  Schedule.modifyDelay(({ duration }) =>
    Effect.succeed(Duration.min(duration, Duration.minutes(5))),
  ),
);

/** `t3_run_output` there, as much of it as a follow reads. */
const RemoteRunOutputTool = Tool.make("t3_run_output", {
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    jobId: Schema.String,
    maxBytes: Schema.optional(Schema.Number),
    waitSeconds: Schema.optional(Schema.Number),
  }),
  success: Schema.Struct({
    command: Schema.String,
    status: CommandJobs.CommandJobStatus,
    exitCode: Schema.NullOr(Schema.Number),
    startedAt: Schema.String,
    finishedAt: Schema.NullOr(Schema.String),
    output: Schema.String,
    outputBytes: Schema.Number,
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
});

const Follow = Schema.Struct({
  threadId: ThreadId,
  /** Absent for a job here. */
  environmentId: Schema.optional(Schema.String),
  jobId: Schema.String,
  command: Schema.String,
});
type Follow = typeof Follow.Type;
const decodeFollow = Schema.decodeUnknownOption(Schema.fromJsonString(Follow));

type Ended = typeof RemoteRunOutputTool.successSchema.Type;

/** Maximum acknowledged job keys kept in memory to bound long-running servers. */
const MAX_ACKNOWLEDGED_KEYS = 2_000;

interface PendingNotice {
  readonly jobKey: string;
  readonly text: string;
  readonly summary: string;
  readonly outcome: "completed" | "failed";
}

interface QueuedBatch {
  readonly runId: RunId;
  readonly messageId: MessageId;
  readonly entries: ReadonlyArray<PendingNotice>;
}

interface RunningFollow {
  readonly threadId: ThreadId;
  fiber?: Fiber.Fiber<void, never> | undefined;
}

export class CommandFollows extends Context.Service<
  CommandFollows,
  {
    /** Wakes `threadId` when the job ends. */
    readonly follow: (input: {
      readonly threadId: ThreadId;
      readonly environmentId?: EnvironmentId | undefined;
      readonly jobId: string;
      readonly command: string;
    }) => Effect.Effect<void>;
    /** Suppresses any undelivered wake-up for a job the originating thread already read or stopped. */
    readonly acknowledge: (input: {
      readonly threadId: ThreadId;
      readonly environmentId?: EnvironmentId | undefined;
      readonly jobId: string;
    }) => Effect.Effect<void>;
    /** Resumes follows saved before a restart. */
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
  }
>()("t3/commands/CommandFollows") {}

const shortCommand = (command: string) => {
  const line = command.split("\n", 1)[0] ?? "";
  const cut = Array.from(line).slice(0, 80).join("");
  return cut.length < command.length ? `${cut}…` : cut;
};

const duration = (from: string, to: string | null) => {
  const ms = (to === null ? Date.now() : Date.parse(to)) - Date.parse(from);
  if (!Number.isFinite(ms) || ms < 0) return undefined;
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
};

const make = Effect.gen(function* () {
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const jobs = yield* CommandJobs.CommandJobs;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const forwarding = yield* PeerForwarding.PeerForwarding;
  const links = yield* PeerLinks.PeerLinks;
  const environment = yield* ServerEnvironment.ServerEnvironment;
  const hereId = yield* environment.getEnvironmentId;
  const followers = yield* Scope.Scope;
  const followsDir = NodePath.join(stateDir, "commands", "follows");
  const running = new Map<string, RunningFollow>();
  const threadLocks = new Map<ThreadId, Semaphore.Semaphore>();
  const queuedByThread = new Map<ThreadId, QueuedBatch>();
  const acknowledged = new Set<string>();
  let sequence = 0;

  const normalizeEnvironmentId = (environmentId: EnvironmentId | string | undefined) =>
    environmentId === undefined || environmentId === hereId ? undefined : environmentId;
  const keyFor = (environmentId: EnvironmentId | string | undefined, jobId: string) =>
    `${normalizeEnvironmentId(environmentId) ?? "here"}-${jobId}`;
  const keyOf = (follow: Follow) => keyFor(follow.environmentId, follow.jobId);
  const ackKey = (threadId: ThreadId, jobKey: string) => `${threadId}:${jobKey}`;
  const soloMessageId = (threadId: ThreadId, jobKey: string) =>
    MessageId.make(`t3-run:${threadId}:${jobKey}`);
  const fileForKey = (jobKey: string) =>
    NodePath.join(followsDir, `${jobKey.replace(/[^A-Za-z0-9_-]/g, "_")}.json`);
  const fileOf = (follow: Follow) => fileForKey(keyOf(follow));

  const lockFor = (threadId: ThreadId) => {
    let lock = threadLocks.get(threadId);
    if (lock === undefined) {
      lock = Semaphore.makeUnsafe(1);
      threadLocks.set(threadId, lock);
    }
    return lock;
  };

  const markAcknowledged = (threadId: ThreadId, jobKey: string) => {
    const key = ackKey(threadId, jobKey);
    acknowledged.delete(key);
    acknowledged.add(key);
    while (acknowledged.size > MAX_ACKNOWLEDGED_KEYS) {
      const oldest = acknowledged.values().next().value;
      if (oldest === undefined) break;
      acknowledged.delete(oldest);
    }
  };

  const save = (follow: Follow) =>
    Effect.promise(async () => {
      await NodeFSP.mkdir(followsDir, { recursive: true, mode: 0o700 });
      const file = fileOf(follow);
      await NodeFSP.writeFile(`${file}.tmp`, `${JSON.stringify(follow)}\n`, { mode: 0o600 });
      await NodeFSP.rename(`${file}.tmp`, file);
    });

  const forgetKey = (jobKey: string) =>
    Effect.promise(() => NodeFSP.rm(fileForKey(jobKey), { force: true }));
  const forget = (follow: Follow) => forgetKey(keyOf(follow));

  const labelOf = (follow: Follow) =>
    follow.environmentId === undefined
      ? environment.getDescriptor.pipe(
          Effect.map((descriptor) => descriptor.label),
          Effect.orElseSucceed(() => "this machine"),
        )
      : links.get(follow.environmentId as EnvironmentId).pipe(
          Effect.map((link) => (link._tag === "Some" ? link.value.label : follow.environmentId)),
          Effect.orElseSucceed(() => follow.environmentId as string),
        );

  /** How a follow reaches the job there: as the thread that started it. */
  const scopeFor = (
    follow: Follow,
  ): Effect.Effect<McpInvocationContext.McpThreadInvocationScope, OrchestratorMcpFailure> =>
    threads.getThreadShell(follow.threadId).pipe(
      Effect.mapError(
        (error) =>
          new OrchestratorMcpFailure({ code: "orchestration_error", message: error.message }),
      ),
      Effect.flatMap((shell) =>
        shell === null || shell.deletedAt !== null
          ? Effect.fail(
              new OrchestratorMcpFailure({ code: "thread_not_found", message: "Thread deleted." }),
            )
          : Effect.succeed({
              environmentId: hereId,
              requestNamespace: `t3-run:${follow.threadId}`,
              thread: {
                threadId: follow.threadId,
                providerSessionId: `t3-run:${follow.jobId}`,
                providerInstanceId: shell.providerInstanceId,
              },
              client: undefined,
              capabilities: new Set(["orchestration"]),
              issuedAt: 0,
            } as McpInvocationContext.McpThreadInvocationScope),
      ),
    );

  /** One wait on the job; its state once it has ended, otherwise undefined. */
  const waitOnce = (follow: Follow): Effect.Effect<Ended | undefined, OrchestratorMcpFailure> =>
    (follow.environmentId === undefined
      ? jobs
          .wait(follow.jobId, { timeout: LOCAL_WAIT, untilDone: true, maxBytes: NOTICE_TAIL_BYTES })
          .pipe(
            Effect.mapError(
              (error) =>
                new OrchestratorMcpFailure({
                  code: error.reason === "not_found" ? "task_not_found" : "orchestration_error",
                  message: error.message,
                }),
            ),
          )
      : scopeFor(follow).pipe(
          Effect.flatMap((scope) =>
            forwarding.call(scope, RemoteRunOutputTool, follow.environmentId as EnvironmentId, {
              jobId: follow.jobId,
              maxBytes: NOTICE_TAIL_BYTES,
              waitSeconds: REMOTE_WAIT_SECONDS,
            }),
          ),
        )
    ).pipe(Effect.map((state) => (state.status === "running" ? undefined : state)));

  const formatBatch = (entries: ReadonlyArray<PendingNotice>) => {
    if (entries.length === 1) {
      const only = entries[0]!;
      return { text: only.text, summary: only.summary, outcome: only.outcome };
    }
    const failedCount = entries.filter((entry) => entry.outcome === "failed").length;
    const summary =
      failedCount === 0
        ? `${entries.length} background commands finished`
        : `${entries.length} background commands finished (${failedCount} failed)`;
    const text = `${entries.length} background commands finished:\n\n${entries
      .map((entry, index) => `${index + 1}. ${entry.text}`)
      .join("\n\n---\n\n")}`;
    return {
      text,
      summary: Array.from(summary).slice(0, 200).join(""),
      outcome: (failedCount === 0 ? "completed" : "failed") as "completed" | "failed",
    };
  };

  const isStillQueued = (threadId: ThreadId, runId: RunId) =>
    threads.getThreadRecords(threadId, ["runs"]).pipe(
      Effect.map((records) =>
        records.runs.some((run) => run.id === runId && run.status === "queued"),
      ),
      Effect.orElseSucceed(() => false),
    );

  const cancelQueuedRun = (threadId: ThreadId, runId: RunId) =>
    threads
      .dispatch({
        type: "queued-run.cancel",
        commandId: CommandId.make(`t3-run-cancel:${runId}:${++sequence}`),
        threadId,
        runId,
      })
      .pipe(
        Effect.as(true),
        Effect.catchCause(() => Effect.succeed(false)),
      );

  const sendBatch = (
    threadId: ThreadId,
    entries: ReadonlyArray<PendingNotice>,
    soloId: string | undefined,
  ) =>
    threads.getThreadShell(threadId).pipe(
      Effect.flatMap((shell) => {
        if (shell === null || shell.deletedAt !== null) {
          queuedByThread.delete(threadId);
          return Effect.void;
        }
        const { text, summary, outcome } = formatBatch(entries);
        const id = soloId ?? `t3-run:${threadId}:batch:${++sequence}-${Date.now()}`;
        const messageId = MessageId.make(id);
        return threads
          .sendToThread({
            projectId: shell.projectId,
            commandId: CommandId.make(id),
            threadId,
            messageId,
            text,
            attachments: [],
            mode: "queue",
            createdBy: "agent",
            creationSource: "server",
            notification: { source: { kind: "command" }, outcome, summary },
          })
          .pipe(
            Effect.tap((sent) =>
              Effect.sync(() => {
                if (sent.delivery === "queued") {
                  queuedByThread.set(threadId, { runId: sent.run.id, messageId, entries });
                } else {
                  queuedByThread.delete(threadId);
                }
              }),
            ),
            Effect.asVoid,
          );
      }),
    );

  const enqueueNotice = (threadId: ThreadId, entry: PendingNotice) =>
    lockFor(threadId).withPermits(1)(
      Effect.uninterruptible(
        Effect.gen(function* () {
          if (acknowledged.has(ackKey(threadId, entry.jobKey))) return;
          const existing = queuedByThread.get(threadId);
          if (existing !== undefined) {
            if (existing.entries.some((item) => item.jobKey === entry.jobKey)) return;
            if (yield* isStillQueued(threadId, existing.runId)) {
              const cancelled = yield* cancelQueuedRun(threadId, existing.runId);
              queuedByThread.delete(threadId);
              if (cancelled) {
                const remaining = existing.entries.filter(
                  (item) => !acknowledged.has(ackKey(threadId, item.jobKey)),
                );
                yield* sendBatch(threadId, [...remaining, entry], undefined);
                return;
              }
            } else {
              queuedByThread.delete(threadId);
            }
          }
          yield* sendBatch(threadId, [entry], `t3-run:${threadId}:${entry.jobKey}`);
        }),
      ),
    );

  const notify = (follow: Follow, text: string, summary: string, outcome: "completed" | "failed") =>
    enqueueNotice(follow.threadId, {
      jobKey: keyOf(follow),
      text,
      summary,
      outcome,
    });

  const reportEnded = Effect.fn("CommandFollows.reportEnded")(function* (
    follow: Follow,
    state: Ended,
  ) {
    // Stopping it was asked for; nobody needs waking for that.
    if (state.status === "stopped") return;
    const label = yield* labelOf(follow);
    const command = shortCommand(follow.command);
    const took = duration(state.startedAt, state.finishedAt);
    const how =
      state.status === "lost"
        ? `was lost: ${label} restarted while it ran`
        : `exited ${state.exitCode}`;
    const summary = `\`${command}\` on ${label} ${how}${took === undefined ? "" : ` after ${took}`}`;
    const target =
      follow.environmentId === undefined ? "" : `environmentId \`${follow.environmentId}\`, `;
    const tail =
      state.output.length === 0
        ? "It printed nothing."
        : `${state.outputBytes > NOTICE_TAIL_BYTES ? "The end of its output" : "Its output"}:\n\n\`\`\`\n${state.output.replace(/```/g, "``​`")}\n\`\`\``;
    const text = `${summary}.\n\n${tail}\n\nMore: t3_run_output with ${target}jobId \`${follow.jobId}\`.`;
    yield* notify(
      follow,
      text,
      Array.from(summary).slice(0, 200).join(""),
      state.status === "exited" && state.exitCode === 0 ? "completed" : "failed",
    );
  });

  const run = Effect.fn("CommandFollows.run")(
    function* (follow: Follow) {
      if (acknowledged.has(ackKey(follow.threadId, keyOf(follow)))) {
        yield* forget(follow);
        return;
      }
      const ended = yield* waitOnce(follow).pipe(
        Effect.repeat({ until: (state) => state !== undefined }),
        // oxlint-disable-next-line t3code/no-unbounded-retry -- follows wait for sleeping linked machines until the job, thread, or link is gone.
        Effect.retry({
          schedule: RETRY,
          // These will not change by waiting: the link or job is gone, or access was taken away.
          while: (error) =>
            error.code !== "capability_denied" &&
            error.code !== "invalid_request" &&
            error.code !== "task_not_found" &&
            error.code !== "thread_not_found",
        }),
        Effect.catch((error) =>
          error.code === "thread_not_found" ||
          acknowledged.has(ackKey(follow.threadId, keyOf(follow)))
            ? Effect.undefined
            : labelOf(follow).pipe(
                Effect.flatMap((label) =>
                  notify(
                    follow,
                    `Following \`${shortCommand(follow.command)}\` (job \`${follow.jobId}\`) on ${label} stopped: ${error.message}`,
                    Array.from(`Lost track of \`${shortCommand(follow.command)}\` on ${label}`)
                      .slice(0, 200)
                      .join(""),
                    "failed",
                  ),
                ),
                Effect.as(undefined),
              ),
        ),
      );
      if (ended !== undefined) yield* reportEnded(follow, ended as Ended);
      yield* forget(follow);
    },
    (effect) => effect.pipe(Effect.ignoreCause({ log: true })),
  );

  const launch = (follow: Follow) =>
    Effect.suspend(() => {
      const key = keyOf(follow);
      if (running.has(key) || acknowledged.has(ackKey(follow.threadId, key))) return Effect.void;
      const slot: RunningFollow = { threadId: follow.threadId };
      running.set(key, slot);
      return run(follow).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            if (running.get(key) === slot) running.delete(key);
          }),
        ),
        Effect.forkIn(followers),
        Effect.tap((fiber) =>
          Effect.sync(() => {
            slot.fiber = fiber;
          }),
        ),
        Effect.asVoid,
      );
    });

  const follow: CommandFollows["Service"]["follow"] = (input) => {
    const environmentId = normalizeEnvironmentId(input.environmentId);
    const record: Follow = {
      threadId: input.threadId,
      ...(environmentId === undefined ? {} : { environmentId }),
      jobId: input.jobId,
      command: input.command,
    };
    return save(record).pipe(Effect.andThen(launch(record)));
  };

  const forgetIfOwnedBy = (threadId: ThreadId, jobKey: string) =>
    Effect.promise(async () => {
      const file = fileForKey(jobKey);
      const text = await NodeFSP.readFile(file, "utf8").catch(() => "");
      if (text === "") return;
      const saved = decodeFollow(text);
      if (saved._tag === "Some" && saved.value.threadId === threadId) {
        await NodeFSP.rm(file, { force: true });
      }
    });

  const acknowledge: CommandFollows["Service"]["acknowledge"] = Effect.fn(
    "CommandFollows.acknowledge",
  )(
    function* (input) {
      const jobKey = keyFor(input.environmentId, input.jobId);
      markAcknowledged(input.threadId, jobKey);
      const active = running.get(jobKey);
      if (active !== undefined && active.threadId === input.threadId) {
        running.delete(jobKey);
        yield* forgetKey(jobKey);
        if (active.fiber !== undefined) {
          yield* Fiber.interrupt(active.fiber).pipe(Effect.forkIn(followers), Effect.asVoid);
        }
      } else if (active === undefined) {
        yield* forgetIfOwnedBy(input.threadId, jobKey);
      }
      yield* lockFor(input.threadId).withPermits(1)(
        Effect.uninterruptible(
          Effect.gen(function* () {
            const existing = queuedByThread.get(input.threadId);
            if (existing !== undefined && existing.entries.some((item) => item.jobKey === jobKey)) {
              if (yield* isStillQueued(input.threadId, existing.runId)) {
                const cancelled = yield* cancelQueuedRun(input.threadId, existing.runId);
                queuedByThread.delete(input.threadId);
                if (cancelled) {
                  const remaining = existing.entries.filter(
                    (item) =>
                      item.jobKey !== jobKey &&
                      !acknowledged.has(ackKey(input.threadId, item.jobKey)),
                  );
                  if (remaining.length > 0) {
                    yield* sendBatch(input.threadId, remaining, undefined);
                  }
                }
              } else {
                queuedByThread.delete(input.threadId);
              }
              return;
            }
            // Fallback for a solo notice queued before a server restart.
            const targetMessageId = soloMessageId(input.threadId, jobKey);
            const records = yield* threads
              .getThreadRecords(input.threadId, ["runs"])
              .pipe(Effect.orElseSucceed(() => null));
            const queued = records?.runs.find(
              (run) => run.status === "queued" && run.userMessageId === targetMessageId,
            );
            if (queued !== undefined) {
              yield* cancelQueuedRun(input.threadId, queued.id);
            }
          }),
        ),
      );
    },
    (effect) => effect.pipe(Effect.ignoreCause({ log: true })),
  );

  const start: CommandFollows["Service"]["start"] = () =>
    forkParked(
      Effect.gen(function* () {
        const names = yield* Effect.promise(() =>
          NodeFSP.readdir(followsDir).catch(() => [] as Array<string>),
        );
        for (const name of names) {
          if (!name.endsWith(".json")) continue;
          const text = yield* Effect.promise(() =>
            NodeFSP.readFile(NodePath.join(followsDir, name), "utf8").catch(() => ""),
          );
          const saved = decodeFollow(text);
          yield* saved._tag === "Some"
            ? launch(saved.value)
            : Effect.promise(() => NodeFSP.rm(NodePath.join(followsDir, name), { force: true }));
        }
      }).pipe(Effect.ignoreCause({ log: true })),
    );

  return CommandFollows.of({ follow, acknowledge, start });
});

export const layer = Layer.effect(CommandFollows, make);
