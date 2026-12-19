const building = process.env.NODE_ENV === 'production'

/** The pages are built as plain files. The ASP.NET Core server sends them, so a shop runs one program and no Node. */
export default {
  ...(building ? { output: 'export' } : { rewrites: async () => [{ source: '/api/:path*', destination: 'http://localhost:5280/api/:path*' }] }),
  // "npm run build" checks the types itself, with the project's own TypeScript.
  typescript: { ignoreBuildErrors: true },
  poweredByHeader: false, devIndicators: false, agentRules: false, experimental: { agentUpgrade: false },
}
