import { z } from "zod";
import { BoundaryViolation, type Boundary } from "./boundary.ts";
import { httpBroker, httpInput, methods } from "./http.ts";

export const boundaryKit = {
  BoundaryViolation,
  httpBroker,
  httpInput,
  methods,
  z,
};

export type BoundaryKit = typeof boundaryKit;
export type BoundaryFactory = (kit: BoundaryKit) => Omit<Boundary, "name">;
