import { z } from "zod";
import { BoundaryViolation, type Boundary } from "./boundary.ts";
import { allowMethods, forwardHttp, parseHttpInput } from "./http.ts";

export const boundaryKit = {
  BoundaryViolation,
  allowMethods,
  forwardHttp,
  parseHttpInput,
  z,
};

export type BoundaryKit = typeof boundaryKit;
export type BoundaryFactory = (kit: BoundaryKit) => Omit<Boundary, "name">;
