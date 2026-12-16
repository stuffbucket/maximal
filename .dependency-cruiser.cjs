/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "no-circular",
      severity: "error",
      comment:
        "Circular dependencies make code hard to reason about and refactor. " +
        "Break cycles by extracting shared types/helpers. The loops that " +
        "already exist are listed in .dependency-cruiser-known-violations.json " +
        "and allowed; a new one fails `bun run deps:check` (and CI).",
      from: {},
      to: { circular: true },
    },
    {
      name: "no-orphans",
      severity: "warn",
      comment:
        "Orphan modules (not reachable from any entry) are typically dead code. " +
        "Either wire them up or delete them.",
      from: {
        orphan: true,
        pathNot: [
          "(^|/)\\.[^/]+\\.(js|cjs|mjs|ts|cts|mts|json)$",
          "\\.d\\.ts$",
          "(^|/)tsconfig\\.json$",
        ],
      },
      to: {},
    },
    {
      name: "not-to-test",
      severity: "error",
      comment:
        "Production code should not depend on test fixtures or specs.",
      from: { pathNot: "^(tests|src/.+\\.test\\.ts$)" },
      to: { path: "^(tests|src/.+\\.test\\.ts$)" },
    },
    {
      name: "no-route-imports-from-lib-or-services",
      severity: "error",
      comment:
        "Layering rule per AGENTS.md: routes -> services -> lib. " +
        "Modules under src/lib and src/services must not import from src/routes.",
      from: { path: "^src/(lib|services)/" },
      to: { path: "^src/routes/" },
    },
    {
      name: "plugins-only-via-composition-root",
      severity: "error",
      comment:
        "The app core sees the plugin system only through the cordis-free " +
        "gateway seam (@stuffbucket/maximal-plugin-sdk/gateway). Only the " +
        "composition and parent control-plane roots under src/lib/plugins/ " +
        "may import the plugin host, packages, " +
        "connector kit, SDK root or cordis. Transport and spool code may " +
        "import the data-only protocol package. See docs/architecture.md → Plugins.",
      from: {
        path: "^src/",
        pathNot:
          "^src/lib/plugins/(compose\\.ts$|generations\\.ts$|generation-(cutover|journal)\\.ts$|exclusive-resource-cutover\\.ts$|(state|provider|host-service)-broker\\.ts$|runner/)",
      },
      to: {
        path: [
          "^packages/plugin-",
          "^packages/connector-kit/",
          "node_modules/.*@deepseek-ai/cordis/",
          // Not a root dependency, so unresolved from src/.
          "^@deepseek-ai/cordis",
        ],
        pathNot: [
          "^packages/plugin-sdk/src/gateway\\.ts$",
          "^packages/plugin-protocol/",
        ],
      },
    },
  ],
  options: {
    doNotFollow: {
      path: ["node_modules"],
    },
    tsConfig: {
      fileName: "tsconfig.json",
    },
    tsPreCompilationDeps: true,
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "require", "node", "default", "types"],
      mainFields: ["module", "main", "types", "typings"],
    },
    reporterOptions: {
      dot: {
        collapsePattern: "node_modules/(?:@[^/]+/[^/]+|[^/]+)",
      },
      archi: {
        collapsePattern:
          "^(?:packages|src|lib|app|bin|test(?:s?)|spec(?:s?))/[^/]+|node_modules/(?:@[^/]+/[^/]+|[^/]+)",
      },
    },
  },
}
