// This file participates in the same strict typecheck as the output adapter.
import type { z } from "zod";
import type { Wire as BlastRadius } from "../src/adapters/wire-contracts/footprint.blast_radius.generated.types.ts";
import type { Wire as BlastRadiusValidator } from "../src/adapters/wire-contracts/footprint.blast_radius.generated.zod.ts";
import type { Wire as Comment } from "../src/adapters/wire-contracts/footprint.comment.generated.types.ts";
import type { Wire as CommentValidator } from "../src/adapters/wire-contracts/footprint.comment.generated.zod.ts";
import type { Wire as Composition } from "../src/adapters/wire-contracts/footprint.composition.generated.types.ts";
import type { Wire as CompositionValidator } from "../src/adapters/wire-contracts/footprint.composition.generated.zod.ts";
import type { Wire as Configuration } from "../src/adapters/wire-contracts/footprint.configuration_names.generated.types.ts";
import type { Wire as ConfigurationValidator } from "../src/adapters/wire-contracts/footprint.configuration_names.generated.zod.ts";
import type { Wire as DependencyRegistry } from "../src/adapters/wire-contracts/footprint.dependency_registry.generated.types.ts";
import type { Wire as DependencyRegistryValidator } from "../src/adapters/wire-contracts/footprint.dependency_registry.generated.zod.ts";
import type { Wire as Landing } from "../src/adapters/wire-contracts/footprint.landing.generated.types.ts";
import type { Wire as LandingValidator } from "../src/adapters/wire-contracts/footprint.landing.generated.zod.ts";
import type { Wire as Overlap } from "../src/adapters/wire-contracts/footprint.overlap.generated.types.ts";
import type { Wire as OverlapValidator } from "../src/adapters/wire-contracts/footprint.overlap.generated.zod.ts";
import type { Wire as PersistedFormats } from "../src/adapters/wire-contracts/footprint.persisted_formats.generated.types.ts";
import type { Wire as PersistedFormatsValidator } from "../src/adapters/wire-contracts/footprint.persisted_formats.generated.zod.ts";
import type { Wire as RevertScenarios } from "../src/adapters/wire-contracts/footprint.revert_scenarios.generated.types.ts";
import type { Wire as RevertScenariosValidator } from "../src/adapters/wire-contracts/footprint.revert_scenarios.generated.zod.ts";

type Equal<A, B> = [A] extends [B] ? [B] extends [A] ? true : false : false;
type Assert<T extends true> = T;

export type GeneratedTypeAgreement = [
  Assert<Equal<BlastRadius, z.infer<typeof BlastRadiusValidator>>>,
  Assert<Equal<Comment, z.infer<typeof CommentValidator>>>,
  Assert<Equal<Composition, z.infer<typeof CompositionValidator>>>,
  Assert<Equal<Configuration, z.infer<typeof ConfigurationValidator>>>,
  Assert<Equal<DependencyRegistry, z.infer<typeof DependencyRegistryValidator>>>,
  Assert<Equal<Landing, z.infer<typeof LandingValidator>>>,
  Assert<Equal<Overlap, z.infer<typeof OverlapValidator>>>,
  Assert<Equal<PersistedFormats, z.infer<typeof PersistedFormatsValidator>>>,
  Assert<Equal<RevertScenarios, z.infer<typeof RevertScenariosValidator>>>,
];
