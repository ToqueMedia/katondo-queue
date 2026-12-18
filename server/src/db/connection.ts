// Database connection using Drizzle ORM + MySQL2

import mysql from 'mysql2/promise';
import { drizzle } from 'drizzle-orm/mysql2';
import * as schema from './schema.js';
import { getConnectionOptions } from './connection-options.js';

const connection = await mysql.createConnection(getConnectionOptions());

export const db = drizzle(connection, { schema, mode: 'default' });

export type Database = typeof db;