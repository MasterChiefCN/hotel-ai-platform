import type { NextConfig } from 'next';
import path from 'node:path';
const config: NextConfig = {
  poweredByHeader: false,
  devIndicators: false,
  redirects: async () => [
    { source: '/dashboard', destination: '/dashboard/agent', permanent: false },
  ],
  output: process.env.DOCKER_BUILD === 'true' ? 'standalone' : undefined,
  outputFileTracingRoot: path.resolve(__dirname, '../..'),
};
export default config;
