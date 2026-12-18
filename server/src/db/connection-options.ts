// Shared MySQL connection options (Drizzle connection and SQL backup)

import type { ConnectionOptions } from 'mysql2/promise';
import { env } from '../config/env.js';

export function getConnectionOptions(): ConnectionOptions {
  return {
    host: env.dbHost,
    port: env.dbPort,
    user: env.dbUser,
    password: env.dbPassword,
    database: env.dbName,
    // MySQL generates a self-signed certificate on first start, so it cannot be
    // verified against a public CA. TLS still encrypts the login and traffic on
    // the internal Docker network, which is what caching_sha2_password requires.
    ssl: env.dbSsl ? { rejectUnauthorized: false } : undefined,
  };
}
