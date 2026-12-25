const dns = require('dns');
const net = require('net');
const { Pool } = require('pg');

// Prefer IPv4 and disable Happy Eyeballs so Node doesn't hang on blackholed IPv6 routes
dns.setDefaultResultOrder('ipv4first');
if (typeof net.setDefaultAutoSelectFamily === 'function') {
  net.setDefaultAutoSelectFamily(false);
}

const poolConfig = {
  connectionString: process.env.DATABASE_URL,
  max: 20,
  idleTimeoutMillis: 30000,
  // Allow enough time for serverless Postgres (e.g., Neon) scale-to-zero cold starts
  connectionTimeoutMillis: Number(process.env.DB_CONNECT_TIMEOUT_MS) || 20000,
  keepAlive: true,
  keepAliveInitialDelayMillis: 10000,
};

if (process.env.DB_SSL === 'true') {
  poolConfig.ssl = { rejectUnauthorized: false };
}

const pool = new Pool(poolConfig);

pool.on('error', (err) => {
  console.error('Unexpected error on idle PostgreSQL client', err);
});

/**
 * Execute a parameterized SQL query using the connection pool.
 * @param {string} text - SQL query string
 * @param {Array} [params] - Query parameters
 * @returns {Promise<import('pg').QueryResult>}
 */
function query(text, params) {
  return pool.query(text, params);
}

/**
 * Acquire a dedicated client from the connection pool.
 * @returns {Promise<import('pg').PoolClient>}
 */
function getClient() {
  return pool.connect();
}

/**
 * Gracefully close all connections in the pool.
 * @returns {Promise<void>}
 */
function closePool() {
  return pool.end();
}

module.exports = {
  pool,
  query,
  getClient,
  closePool,
};
