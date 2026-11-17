import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { StringDecoder } from "node:string_decoder";
import { z } from "zod";

/** A permanent protocol/admission rejection. Retrying the same request cannot help. */
export class ManagedCommandRejection extends Error {
  readonly code = "managed_command_rejected";
  readonly notAdmitted: boolean;
  constructor(message: string, notAdmitted = false) {
    super(message);
    this.notAdmitted = notAdmitted;
  }
}

export const jobIdentitySchema = z
  .object({
    id: z.string().min(1).max(200),
    workId: z.number().int().positive(),
    conversationId: z.number().int().positive(),
    environmentIncarnation: z.string().min(1),
  })
  .strict();
export type JobIdentity = z.infer<typeof jobIdentitySchema>;
export const commandSpecSchema = z
  .object({
    command: z.string().min(1).max(100_000),
    cwd: z.string().min(1).max(4096),
    label: z.string().max(200).optional(),
    deadline: z.number().int().positive(),
    maxOutputBytes: z
      .number()
      .int()
      .min(4096)
      .max(4 * 1024 * 1024)
      .default(256 * 1024),
  })
  .strict();
export type CommandSpec = z.input<typeof commandSpecSchema>;
export const jobStatusSchema = z.discriminatedUnion("state", [
  z.object({ state: z.enum(["running", "stopping"]), startedAt: z.number() }),
  z.object({
    state: z.literal("exited"),
    exitCode: z.number(),
    finishedAt: z.number(),
  }),
  z.object({
    state: z.literal("cancelled"),
    reason: z.string(),
    finishedAt: z.number(),
  }),
  z.object({
    state: z.literal("uncertain"),
    reason: z.string(),
    finishedAt: z.number(),
  }),
]);
export type JobStatus = z.infer<typeof jobStatusSchema>;
export const outputPageSchema = z.object({
  text: z.string(),
  cursor: z.string(),
  truncated: z.boolean(),
  hasMore: z.boolean(),
});
export type OutputPage = z.infer<typeof outputPageSchema>;
export const jobSnapshotSchema = z.object({
  identity: jobIdentitySchema,
  spec: commandSpecSchema,
  status: jobStatusSchema,
  output: outputPageSchema,
  observedAt: z.number(),
  processAlive: z.boolean(),
});
export type JobSnapshot = z.infer<typeof jobSnapshotSchema>;
export const commandCapabilitiesSchema = z.object({
  version: z.literal(1),
  environmentIncarnation: z.string(),
});
export interface ManagedCommands {
  capabilities(): Promise<z.infer<typeof commandCapabilitiesSchema>>;
  start(identity: JobIdentity, spec: CommandSpec): Promise<JobStatus>;
  inspect(identity: JobIdentity): Promise<JobSnapshot>;
  output(identity: JobIdentity, cursor?: string): Promise<OutputPage>;
  stop(identity: JobIdentity): Promise<JobStatus>;
}
export const commandRequestSchema = z.discriminatedUnion("method", [
  z.object({ method: z.literal("capabilities") }).strict(),
  z
    .object({
      method: z.literal("start"),
      identity: jobIdentitySchema,
      spec: commandSpecSchema,
    })
    .strict(),
  z
    .object({ method: z.literal("inspect"), identity: jobIdentitySchema })
    .strict(),
  z
    .object({
      method: z.literal("output"),
      identity: jobIdentitySchema,
      cursor: z.string().max(1000).optional(),
    })
    .strict(),
  z.object({ method: z.literal("stop"), identity: jobIdentitySchema }).strict(),
]);
interface Job {
  identity: JobIdentity;
  spec: z.output<typeof commandSpecSchema>;
  status: JobStatus;
  child?: ChildProcess;
  tombstone?: boolean;
  birth?: string;
  output: Buffer;
  offset: number;
  cursorKey: string;
  deadline?: ReturnType<typeof setTimeout>;
  kill?: ReturnType<typeof setTimeout>;
}
// Linux starttime identifies the group leader, not just its recyclable PID.
function birth(pid: number): string | undefined {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];
  } catch {
    return undefined;
  }
}
function terminal(status: JobStatus): boolean {
  return status.state !== "running" && status.state !== "stopping";
}
/** Live boot-local authority only. Files in the worker workspace never authorize replay/adoption.
 * Retains a bounded output ring, not an unbounded full-output file. At capacity admission
 * fails closed; terminal identities are never evicted and accidentally respawned.
 */
export class ManagedCommandRunner implements ManagedCommands {
  readonly environmentIncarnation = randomUUID();
  private readonly jobs = new Map<string, Job>();
  private closed = false;
  private readonly options: {
    maxConcurrent?: number;
    maxJobs?: number;
    graceMs?: number;
    maxDurationMs?: number;
  };
  constructor(
    options: {
      maxConcurrent?: number;
      maxJobs?: number;
      graceMs?: number;
      maxDurationMs?: number;
    } = {},
  ) {
    this.options = options;
  }
  async capabilities(): Promise<z.infer<typeof commandCapabilitiesSchema>> {
    if (process.platform !== "linux") {
      throw new Error("Managed commands require Linux process groups");
    }
    return { version: 1, environmentIncarnation: this.environmentIncarnation };
  }
  private find(raw: JobIdentity): Job {
    const identity = jobIdentitySchema.parse(raw);
    if (identity.environmentIncarnation !== this.environmentIncarnation) {
      throw new ManagedCommandRejection(
        "Managed command generation lost; replay refused",
      );
    }
    const job = this.jobs.get(identity.id);
    if (!job) {
      throw new Error("Unknown managed command identity");
    }
    if (JSON.stringify(job.identity) !== JSON.stringify(identity)) {
      throw new ManagedCommandRejection("Unknown managed command identity");
    }
    return job;
  }
  async start(raw: JobIdentity, input: CommandSpec): Promise<JobStatus> {
    await this.capabilities();
    const identity = jobIdentitySchema.parse(raw);
    const spec = commandSpecSchema.parse(input);
    if (identity.environmentIncarnation !== this.environmentIncarnation) {
      throw new ManagedCommandRejection(
        "Managed command generation lost; replay refused",
      );
    }
    if (this.jobs.has(identity.id)) {
      const job = this.find(identity);
      if (!job.tombstone && JSON.stringify(job.spec) !== JSON.stringify(spec)) {
        throw new ManagedCommandRejection("Managed command spec is immutable");
      }
      return { ...job.status };
    }
    if (this.closed) {
      throw new ManagedCommandRejection("Managed commands closed", true);
    }
    if (this.jobs.size >= (this.options.maxJobs ?? 1024)) {
      throw new ManagedCommandRejection(
        "Managed command ledger capacity reached",
        true,
      );
    }
    const duration = spec.deadline - Date.now();
    let reason: string | undefined;
    if (
      [...this.jobs.values()].filter((job) => !terminal(job.status)).length >=
      (this.options.maxConcurrent ?? 4)
    ) {
      reason = "Managed command concurrency limit reached";
    } else if (
      duration <= 0 ||
      duration > (this.options.maxDurationMs ?? 4 * 60 * 60 * 1000)
    ) {
      reason = "Invalid managed command deadline";
    }
    if (reason) {
      const status: JobStatus = {
        state: "cancelled",
        reason,
        finishedAt: Date.now(),
      };
      this.jobs.set(identity.id, {
        identity,
        spec,
        status,
        output: Buffer.alloc(0),
        offset: 0,
        cursorKey: randomUUID(),
      });
      return { ...status };
    }
    // Keep a live session/group leader until the daemon tears down the group.
    // TERM is ignored by this tiny supervisor, not by the actual command. This
    // prevents PID reuse between TERM and KILL and cleans up orphan descendants.
    const supervisor = `
      const {spawn} = require('node:child_process');
      const {writeSync} = require('node:fs');
      process.on('SIGTERM', () => {});
      const owner = Number(process.argv[2]);
      const terminate = () => process.kill(-process.pid, 'SIGKILL');
      setInterval(() => { if (process.ppid !== owner) terminate(); }, 100);
      setTimeout(terminate, Number(process.argv[3]));
      const child = spawn('/bin/sh', ['-c', process.argv[1]], {stdio:['ignore',1,2]});
      const report = value => {
        try { writeSync(3, JSON.stringify(value)+'\\n'); }
        catch { terminate(); }
      };
      child.on('error', error => report({error:error.message}));
      child.on('exit', (code,signal) => report({code,signal}));
    `;
    const child = spawn(
      process.execPath,
      [
        "-e",
        supervisor,
        spec.command,
        String(process.pid),
        String(duration + (this.options.graceMs ?? 1000) + 1000),
      ],
      {
        cwd: spec.cwd,
        detached: true,
        stdio: ["ignore", "pipe", "pipe", "pipe"],
      },
    );
    const job: Job = {
      identity,
      spec,
      child,
      status: { state: "running", startedAt: Date.now() },
      birth: child.pid ? birth(child.pid) : undefined,
      output: Buffer.alloc(0),
      offset: 0,
      cursorKey: randomUUID(),
    };
    this.jobs.set(identity.id, job);
    for (const stream of [child.stdout, child.stderr]) {
      const decoder = new StringDecoder("utf8");
      stream?.on("data", (data: Buffer) =>
        this.append(job, decoder.write(data)),
      );
      stream?.on("end", () => this.append(job, decoder.end()));
    }
    child.once("error", (error) => {
      clearTimeout(job.deadline);
      job.status = {
        state: "uncertain",
        reason: `Spawn failed: ${error.message}`,
        finishedAt: Date.now(),
      };
    });
    let outcome: JobStatus | undefined;
    let result = "";
    child.stdio[3]?.on("data", (data: Buffer) => {
      result += data.toString("utf8");
      if (result.length > 4096) {
        outcome = {
          state: "uncertain",
          reason: "Invalid supervisor result",
          finishedAt: Date.now(),
        };
      } else if (result.includes("\n")) {
        try {
          const info = z
            .object({
              code: z.number().nullable().optional(),
              signal: z.string().nullable().optional(),
              error: z.string().optional(),
            })
            .parse(JSON.parse(result.trim()));
          outcome =
            typeof info.code === "number"
              ? { state: "exited", exitCode: info.code, finishedAt: Date.now() }
              : {
                  state: "uncertain",
                  reason: info.error ?? `Command ended by ${info.signal}`,
                  finishedAt: Date.now(),
                };
        } catch {
          outcome = {
            state: "uncertain",
            reason: "Invalid supervisor result",
            finishedAt: Date.now(),
          };
        }
      } else {
        return;
      }
      if (job.status.state !== "stopping") {
        this.signal(job, "SIGKILL");
      }
    });
    child.once("close", () => {
      clearTimeout(job.deadline);
      clearTimeout(job.kill);
      if (terminal(job.status)) {
        return;
      }
      job.status =
        job.status.state === "stopping"
          ? {
              state: "cancelled",
              reason: "Termination requested",
              finishedAt: Date.now(),
            }
          : (outcome ?? {
              state: "uncertain",
              reason: "Supervisor lost",
              finishedAt: Date.now(),
            });
    });
    job.deadline = setTimeout(() => {
      void this.stop(identity);
    }, duration);
    job.deadline.unref();
    return { ...job.status };
  }
  private append(job: Job, text: string): void {
    job.output = Buffer.concat([job.output, Buffer.from(text)]);
    let drop = Math.max(0, job.output.length - job.spec.maxOutputBytes);
    while (drop < job.output.length && (job.output[drop] & 0xc0) === 0x80) {
      drop++;
    }
    job.offset += drop;
    job.output = job.output.subarray(drop);
  }
  async output(identity: JobIdentity, cursor?: string): Promise<OutputPage> {
    const job = this.find(identity);
    let offset = job.offset;
    if (cursor !== undefined) {
      const [key, value, extra] = cursor.split(":");
      if (
        key !== job.cursorKey ||
        !/^\d+$/.test(value ?? "") ||
        extra !== undefined
      ) {
        throw new Error("Invalid output cursor");
      }
      offset = Number(value);
      if (
        !Number.isSafeInteger(offset) ||
        offset > job.offset + job.output.length
      ) {
        throw new Error("Invalid output cursor");
      }
    }
    const truncated = offset < job.offset;
    const start = Math.max(offset - job.offset, 0);
    if (start < job.output.length && (job.output[start] & 0xc0) === 0x80) {
      throw new Error("Cursor is not a UTF8 boundary");
    }
    let end = Math.min(start + 16 * 1024, job.output.length);
    while (end < job.output.length && (job.output[end] & 0xc0) === 0x80) {
      end--;
    }
    return {
      text: job.output.subarray(start, end).toString("utf8"),
      cursor: `${job.cursorKey}:${job.offset + end}`,
      truncated,
      hasMore: end < job.output.length,
    };
  }
  async inspect(identity: JobIdentity): Promise<JobSnapshot> {
    const job = this.find(identity);
    return {
      identity: { ...job.identity },
      spec: { ...job.spec },
      status: { ...job.status },
      output: await this.output(identity),
      observedAt: Date.now(),
      processAlive:
        !!job.child?.pid &&
        birth(job.child.pid) === job.birth &&
        job.birth !== undefined,
    };
  }
  private signal(job: Job, signal: NodeJS.Signals): void {
    const pid = job.child?.pid;
    if (!pid || !job.birth) {
      return;
    }
    const current = birth(pid);
    // Only the exact live supervisor authorizes signals, never a saved PID.
    if (current !== job.birth) {
      return;
    }
    try {
      process.kill(-pid, signal);
    } catch (error) {
      if (!(
        error instanceof Error &&
        "code" in error &&
        error.code === "ESRCH"
      )) {
        throw error;
      }
    }
  }
  async stop(raw: JobIdentity): Promise<JobStatus> {
    const identity = jobIdentitySchema.parse(raw);
    if (identity.environmentIncarnation !== this.environmentIncarnation) {
      throw new ManagedCommandRejection(
        "Managed command generation lost; replay refused",
      );
    }
    if (!this.jobs.has(identity.id)) {
      if (this.jobs.size >= (this.options.maxJobs ?? 1024)) {
        throw new ManagedCommandRejection(
          "Managed command ledger capacity reached",
        );
      }
      // A cancellation can overtake acceptance. Keep an immutable identity
      // tombstone so a delayed start cannot spawn after cancellation succeeded.
      this.jobs.set(identity.id, {
        identity,
        tombstone: true,
        spec: {
          command: "<cancelled before admission>",
          cwd: process.cwd(),
          deadline: Date.now(),
          maxOutputBytes: 4096,
        },
        status: {
          state: "cancelled",
          reason: "Cancelled before admission",
          finishedAt: Date.now(),
        },
        output: Buffer.alloc(0),
        offset: 0,
        cursorKey: randomUUID(),
      });
    }
    const job = this.find(identity);
    if (job.status.state !== "running") {
      return { ...job.status };
    }
    job.status = { state: "stopping", startedAt: job.status.startedAt };
    this.signal(job, "SIGTERM");
    job.kill = setTimeout(() => {
      this.signal(job, "SIGKILL");
    }, this.options.graceMs ?? 1000);
    job.kill.unref();
    return { ...job.status };
  }
  async close(): Promise<void> {
    this.closed = true;
    await Promise.all(
      [...this.jobs.values()].map(async (job) => {
        await this.stop(job.identity);
        if (!job.child || terminal(job.status)) {
          return;
        }
        await new Promise<void>((resolve, reject) => {
          const timeout = setTimeout(
            () => reject(new Error("Managed command termination unconfirmed")),
            (this.options.graceMs ?? 1000) + 5000,
          );
          job.child?.once("close", () => {
            clearTimeout(timeout);
            resolve();
          });
        });
      }),
    );
  }
}
