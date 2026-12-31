import type { Shape_fact, Shape_limitation, Shape_package } from "../adapters/wire-contracts/footprint.dependency_registry.generated.types.ts";
import type { FileChange } from "../footprint.ts";
import type { CommitId } from "./git.ts";

export type RegistryName = Shape_package["registry"];

export interface DependencyArtifact {
  readonly url: string;
  readonly digest: string;
}

export interface LockedDependency {
  readonly version: string;
  readonly integrity?: string;
  readonly artifacts?: readonly DependencyArtifact[];
}

export interface ChangedDependency {
  readonly name: string;
  readonly registry: RegistryName;
  readonly manifest: string;
  readonly requested: string;
  readonly lockfile?: string;
  readonly locked?: LockedDependency;
  readonly previousVersion?: string;
  readonly reason?: "non_registry_source" | "exact_version_unavailable";
}

export interface DependencyInputs {
  readonly dependencies: readonly ChangedDependency[];
  readonly unavailableManifests: readonly string[];
}

export interface DependencyInputPort {
  changedDependencies(
    changes: readonly FileChange[], base: CommitId, head: CommitId,
    ambiguous: ReadonlySet<string>,
  ): Promise<DependencyInputs>;
}

export type RegistryFact = Readonly<Shape_fact>;
export type RegistryLimitation = Readonly<Shape_limitation & { sharedAllowance?: true }>;

export interface PackageRegistryEvidence {
  readonly facts: readonly RegistryFact[];
  readonly limitations: readonly RegistryLimitation[];
}

export interface DependencyRegistryPort {
  lookup(dependency: ChangedDependency & { readonly locked: LockedDependency }): Promise<PackageRegistryEvidence>;
}

export interface RegistryRow extends ChangedDependency, PackageRegistryEvidence {}

export interface DependencyRegistryResult {
  readonly packages: readonly RegistryRow[];
  readonly unavailableManifests: readonly string[];
}
