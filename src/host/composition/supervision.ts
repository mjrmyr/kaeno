import { createHash } from "node:crypto";
import {
  liveWork,
  type ReadNativeSupervisionEvidence,
} from "../../core/application/index.ts";

/** Lazy source-owner projections: no transcript/log scans, backend requests, credentials or inferred test results. */
export async function composeSupervision(options: {
  publications: boolean;
}): Promise<ReadNativeSupervisionEvidence> {
  const { inspectCommandEvidence } =
    await import("../../extensions/jobs/index.ts");
  const publications = options.publications
    ? (await import("../../extensions/github/index.ts")).inspectPublications
    : undefined;
  return async (tx, target) => {
    const evidence: Awaited<
      ReturnType<ReadNativeSupervisionEvidence>
    >["evidence"] = [];
    const jobs = await inspectCommandEvidence(tx, target.workId, 10);
    for (const job of jobs.slice(-10)) {
      const fingerprint = createHash("sha256")
        .update(JSON.stringify([target.workId, job]))
        .digest("hex");
      evidence.push({
        ref: `managed-job:${fingerprint}`,
        kind: "dependency",
        summary: `Native managed-command observation: job=${job.id}, state=${job.state}. ${job.state === "exited" ? `exitCode=${job.exitCode}, finishedAt=${job.finishedAt}` : "Reasons/output are intentionally omitted."} This is process/dependency evidence, not proof of test success or goal completion. No command, label or output text is included.`,
      });
    }
    for (const publication of (await publications?.(tx, target.ticket, 10)) ??
      []) {
      const fingerprint = createHash("sha256")
        .update(JSON.stringify(publication))
        .digest("hex");
      evidence.push({
        ref: `github-publication:${fingerprint}`,
        kind: "artifact",
        summary: `Last native-acknowledged publication: repository ID ${publication.repository}, commit ${publication.head}, pull request ${publication.pullRequest ?? "not acknowledged"}. This is a published revision, not proof of correctness, remote current state or successful tests.`,
      });
    }
    const children = await liveWork(tx, target.conversation);
    if (children.length) {
      evidence.push({
        ref: `children:${children.map(String).join(",").slice(0, 140)}`,
        kind: "dependency",
        summary: `Owned unfinished child Assignments: ${children.map(String).join(", ").slice(0, 900)}. Liveness alone is not progress; their work is an outstanding dependency.`,
      });
    }
    let waitingOn: "children" | "job" | undefined;
    if (children.length) {
      waitingOn = "children";
    } else if (
      jobs.some(
        (job) =>
          !job.settled && ["intent", "running", "stopping"].includes(job.state),
      )
    ) {
      waitingOn = "job";
    }
    return {
      evidence: evidence.slice(-20),
      ...(waitingOn ? { waitingOn } : {}),
    };
  };
}
