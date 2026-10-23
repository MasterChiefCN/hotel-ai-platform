Object.assign(process.env, {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://test:test@localhost:5432/test',
  REDIS_URL: 'redis://localhost:6379/15',
  CHANNEL_ENCRYPTION_KEY: '1'.repeat(64),
  STORAGE_DRIVER: 'memory',
  API_DOCS_ENABLED: 'false',
});
