import type { DependencyInputs, DependencyRegistryPort, DependencyRegistryResult, RegistryRow } from "./ports/dependencies.ts";

export async function readDependencyRegistry(
  inputs: DependencyInputs, registry: DependencyRegistryPort | null,
): Promise<DependencyRegistryResult> {
  const packages: RegistryRow[] = [];
  for (const dependency of inputs.dependencies) {
    const { locked, reason } = dependency;
    if (locked === undefined) {
      const explanation = reason === "non_registry_source"
        ? "The dependency uses a source outside the public registry."
        : "The pinned lockfile did not provide an unambiguous public release.";
      packages.push({ ...dependency, facts: [], limitations: [{ field: "Registry lookup", reason: explanation }] });
    } else if (registry === null) {
      packages.push({ ...dependency, facts: [], limitations: [{ field: "Registry lookup", reason: "Registry lookups were disabled for this run." }] });
    } else {
      packages.push({ ...dependency, ...await registry.lookup({ ...dependency, locked }) });
    }
  }
  return { packages, unavailableManifests: inputs.unavailableManifests };
}
