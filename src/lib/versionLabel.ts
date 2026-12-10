/** "1.0.0-alpha.5-dev.222 (abc1234)" for CI test builds, otherwise the plain version. */
export function versionLabel(version: string, commit: string = typeof __GD_COMMIT__ === "string" ? __GD_COMMIT__ : ""): string {
  return commit ? `${version} (${commit})` : version;
}
