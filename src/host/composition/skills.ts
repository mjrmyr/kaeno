import { join } from "node:path";
import { directorySource } from "../../extensions/definitions/index.ts";

export const KAENO_SKILLS = directorySource(
  "kaeno",
  join(import.meta.dirname, "../../../skills"),
);

export const KAENO_ROUTER_SKILLS = ["kaeno:egress"];
