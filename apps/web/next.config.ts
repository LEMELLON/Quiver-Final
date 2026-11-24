import type { NextConfig } from 'next'
import { fileURLToPath } from 'node:url'

try {
  process.loadEnvFile(fileURLToPath(new URL('../../.env.local', import.meta.url)))
} catch {
  // Absent on Vercel: env comes from the dashboard.
}

const config: NextConfig = { transpilePackages: ['@quiver/db', '@quiver/ai-aqg', '@quiver/doc-ingest'] }
export default config
