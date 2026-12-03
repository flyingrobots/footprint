import type { TestPort, TestRequest } from "./ports/tests.ts";

export async function compareTestResults(_provider: TestPort, _request: TestRequest) {
  return { comparisons: [], limitations: [] };
}
