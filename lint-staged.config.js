// Pre-commit (simple-git-hooks → lint-staged). lint-staged hides unstaged
// changes while these run, so the checks see exactly what is being committed.
//
// The staged files are linted, fixed and scanned for secrets; then the
// repo-wide checks CI's quality job runs (check:fast, about 8 s warm) run once,
// so a lint, type, cast or dependency-loop failure stops the commit instead of
// surfacing in CI. Tests stay in `bun run check:deep`: they take minutes.
export default {
  "*": [
    "bun run lint --fix",
    "bash scripts/secret-scan.sh",
    () => "bun run check:fast",
  ],
}
