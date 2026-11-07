/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      comment: 'Circular dependencies make the code hard to reason about and test.',
      severity: 'error',
      from: {},
      to: { circular: true, dependencyTypes: ["npm","local","core","unknown"] },
    },
    {
      name: 'no-apps-depend-on-each-other',
      comment: 'Apps must not import from each other; they share code through packages/shared.',
      severity: 'error',
      from: { path: '^apps/(web|api|pages)' },
      to: {
        path: '^apps/(web|api|pages)',
        pathNot: '^apps/$1',
      },
    },
    {
      name: 'no-shared-depends-on-apps',
      comment: 'packages/shared is the lowest layer and must not depend on apps.',
      severity: 'error',
      from: { path: '^packages/' },
      to: { path: '^apps/' },
    },
  ],
  options: {
    doNotFollow: {
      path: 'node_modules',
    },
    exclude: {
      path: [
        '^node_modules/',
        '^dist/',
        '^dist-/',
        '^legacy/',
        '\\.generated/',
        '^apps/api/drizzle/',
        '^coverage/',
        '\\.dependency-cruiser\\.cjs$',
      ].join('|'),
    },
    tsPreCompilationDeps: true,
    combinedDependencies: false,
    moduleSystems: ['es6'],
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'node', 'default'],
    },
    reporterOptions: {
      dot: {
        collapsePattern: '^(packages|apps)/[^/]+/',
      },
      archi: {
        collapsePattern: '^(packages|apps)/[^/]+/',
      },
    },
  },
};
