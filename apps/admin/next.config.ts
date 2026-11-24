import type { NextConfig } from 'next'
import { resolve } from 'node:path'

try {
  process.loadEnvFile(resolve(import.meta.dirname, '../../.env.local'))
} catch {
  // absent on Vercel; env comes from project settings
}

const config: NextConfig = { transpilePackages: ['@quiver/db'] }
export default config
