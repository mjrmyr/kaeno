import { interval } from "./bounds.ts";
import { open } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { probeCalendar, transport } from "./calendar.ts";
import { probeMail } from "./mail.ts";
import { davUrl } from "./network.ts";

export function configuration(args: string[]): Selection {
  if (args[0] !== "--opt-in") {
    throw new Error("opt-in required");
  }
  const allowed = [
    "--secret-file",
    "--mailbox",
    "--uid",
    "--calendar",
    "--start",
    "--end",
    "--max-bytes",
  ];
  const values: Record<string, string> = {};
  for (let argumentIndex = 1; argumentIndex < args.length; argumentIndex += 2) {
    const key = args[argumentIndex];
    const value = args[argumentIndex + 1];
    if (!allowed.includes(key) || !value || key in values) {
      throw new Error("configuration rejected");
    }
    values[key] = value;
  }
  if (allowed.some((key) => !values[key])) {
    throw new Error("configuration rejected");
  }
  const uid = Number(values["--uid"]);
  const maxBytes = Number(values["--max-bytes"]);
  if (
    !Number.isSafeInteger(uid) ||
    uid < 1 ||
    uid > 4294967295 ||
    !Number.isInteger(maxBytes) ||
    maxBytes < 1 ||
    maxBytes > 65536 ||
    !isAbsolute(values["--secret-file"]) ||
    values["--mailbox"].length > 256 ||
    /[\r\n\0]/.test(values["--mailbox"])
  ) {
    throw new Error("configuration rejected");
  }
  interval(values["--start"], values["--end"]);
  davUrl(values["--calendar"]);
  return {
    secretFile: values["--secret-file"],
    mailbox: values["--mailbox"],
    uid,
    maxBytes,
    calendar: values["--calendar"],
    start: values["--start"],
    end: values["--end"],
  };
}
async function secret(path: string) {
  // O_NOFOLLOW protects the final component; operator must protect parent directories.
  const { constants } = await import("node:fs");
  const file = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = await file.stat();
    if (
      !stat.isFile() ||
      stat.size > 4096 ||
      (stat.mode & 0o777) !== 0o600 ||
      stat.uid !== process.getuid?.()
    ) {
      throw new Error("secret rejected");
    }
    const bytes = Buffer.alloc(4097);
    const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
    if (bytesRead > 4096) {
      throw new Error("secret rejected");
    }
    const data: unknown = JSON.parse(
      bytes.subarray(0, bytesRead).toString("utf8"),
    );
    if (
      typeof data !== "object" ||
      data === null ||
      !("user" in data) ||
      !("pass" in data)
    ) {
      throw new Error("secret rejected");
    }
    if (
      typeof data.user !== "string" ||
      typeof data.pass !== "string" ||
      !data.user ||
      !data.pass ||
      data.user.length > 320 ||
      data.pass.length > 256 ||
      /[\r\n\0:]/.test(data.user) ||
      /[\r\n\0]/.test(data.pass) ||
      Object.keys(data).some((key) => key !== "user" && key !== "pass")
    ) {
      throw new Error("secret rejected");
    }
    return { user: data.user, pass: data.pass };
  } finally {
    await file.close();
  }
}
export async function run(args: string[]): Promise<FeasibilityReport> {
  const selection = configuration(args);
  const credentials = await secret(selection.secretFile);
  // Fixed diagnostics only. Provider errors can contain credentials, URLs or source data.
  const mail = await probeMail(credentials, selection).catch(() => ({
    status: "failed",
    coverage: "missing",
  }));
  const calendar = await probeCalendar(selection, transport(credentials)).catch(
    () => ({
      status: "failed",
      coverage: "missing",
    }),
  );
  return {
    feasibilityGate: "closed-pending-operator-validation",
    mail,
    calendar,
    reminders: "unsupported",
    providerReadOnlyCredential: false,
    fullSync: false,
  };
}

interface Selection {
  secretFile: string;
  mailbox: string;
  uid: number;
  maxBytes: number;
  calendar: string;
  start: string;
  end: string;
}
interface FeasibilityReport {
  feasibilityGate: string;
  mail: { status: string };
  calendar: { status: string };
  reminders: string;
  providerReadOnlyCredential: boolean;
  fullSync: boolean;
}
