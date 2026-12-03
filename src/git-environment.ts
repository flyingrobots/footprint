const REPOSITORY_LOCATION = [
  "GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_COMMON_DIR", "GIT_NAMESPACE", "GIT_PREFIX", "GIT_CEILING_DIRECTORIES", "GIT_DISCOVERY_ACROSS_FILESYSTEM",
  "GIT_SHALLOW_FILE", "GIT_REPLACE_REF_BASE", "GIT_NO_REPLACE_OBJECTS", "GIT_GRAFT_FILE", "GIT_QUARANTINE_PATH",
];

/** Let Git find its repository from the explicitly supplied working directory. */
export function stripGitRepositoryLocation(env: Readonly<Record<string, string | undefined>>): Record<string, string | undefined> {
  const clean = { ...env };
  for (const name of REPOSITORY_LOCATION) delete clean[name];
  return clean;
}
