import type { BasketBeatApi } from "./adapter";
import { mockApi } from "./mock";

// Showcase build: no live API adapter or remote service calls.
export const apiMode: "live" | "mock" = "mock" as "live" | "mock";
export const api: BasketBeatApi = mockApi;
