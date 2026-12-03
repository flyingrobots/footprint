import { Wire as blastRadius } from "./footprint.blast_radius.generated.zod.ts";
import { Wire as comment } from "./footprint.comment.generated.zod.ts";
import { Wire as composition } from "./footprint.composition.generated.zod.ts";
import { Wire as configurationNames } from "./footprint.configuration_names.generated.zod.ts";
import { Wire as dependencyRegistry } from "./footprint.dependency_registry.generated.zod.ts";
import { Wire as landing } from "./footprint.landing.generated.zod.ts";
import { Wire as overlap } from "./footprint.overlap.generated.zod.ts";
import { Wire as persistedFormats } from "./footprint.persisted_formats.generated.zod.ts";
import { Wire as revertScenarios } from "./footprint.revert_scenarios.generated.zod.ts";

export const generatedValidators = new Map<string, { safeParse(input: unknown): { success: boolean } }>([
  ["footprint.blast_radius", blastRadius],
  ["footprint.comment", comment],
  ["footprint.composition", composition],
  ["footprint.configuration_names", configurationNames],
  ["footprint.dependency_registry", dependencyRegistry],
  ["footprint.landing", landing],
  ["footprint.overlap", overlap],
  ["footprint.persisted_formats", persistedFormats],
  ["footprint.revert_scenarios", revertScenarios],
]);
