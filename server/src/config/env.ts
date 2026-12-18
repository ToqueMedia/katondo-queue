// Server environment configuration

import 'dotenv/config';

export const env = {
  port: parseInt(process.env.PORT || '3001', 10),
  nodeEnv: process.env.NODE_ENV || 'development',
  dbHost: process.env.DB_HOST || 'localhost',
  dbPort: parseInt(process.env.DB_PORT || '3306', 10),
  dbUser: process.env.DB_USER || 'root',
  dbPassword: process.env.DB_PASSWORD || 'root',
  dbName: process.env.DB_NAME || 'katondo_queue',
  // Connect to MySQL over TLS. Required in Docker: MySQL 8 (caching_sha2_password)
  // refuses the first non-TLS login after every restart until its auth cache is warm.
  dbSsl: process.env.DB_SSL === 'true',
  jwtSecret: process.env.JWT_SECRET || 'change-this-to-a-random-secret-in-production',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '15m',
  jwtRefreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '7d',
  // Reception idle logout — minutes without attendance before the station is released (optional)
  receptionIdleTimeoutMinutes: parsePositiveInt(process.env.RECEPTION_IDLE_TIMEOUT_MINUTES, 90),
  // Minutes before the idle logout when the receptionist is warned
  receptionIdleWarningMinutes: 5,
} as const;

function parsePositiveInt(value: string | undefined, fallback: number): number {
  const parsed = parseInt(value || '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function validateEnv() {
  if (env.nodeEnv === 'production' && env.jwtSecret === 'change-this-to-a-random-secret-in-production') {
    throw new Error('JWT_SECRET must be changed in production');
  }
}