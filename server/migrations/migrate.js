const fs = require('fs');
const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const { getClient, closePool } = require('../config/database');

async function runMigrations() {
  let client;
  let exitCode = 0;

  try {
    const migrationFiles = fs
      .readdirSync(__dirname)
      .filter((file) => file.endsWith('.sql'))
      .sort();

    console.log(`Found ${migrationFiles.length} migration file(s): ${migrationFiles.join(', ')}`);

    console.log('Acquiring database client...');
    client = await getClient();

    console.log('Beginning transaction...');
    await client.query('BEGIN');

    for (const migrationFile of migrationFiles) {
      const migrationPath = path.join(__dirname, migrationFile);
      const sql = fs.readFileSync(migrationPath, 'utf8');
      console.log(`Executing ${migrationFile}...`);
      await client.query(sql);
    }

    await client.query('COMMIT');
    console.log('All migrations committed successfully.');
  } catch (error) {
    exitCode = 1;
    console.error('Migration failed:', error);

    if (client) {
      try {
        console.log('Rolling back transaction...');
        await client.query('ROLLBACK');
        console.log('Transaction rolled back.');
      } catch (rollbackError) {
        console.error('Failed to roll back transaction:', rollbackError);
      }
    }
  } finally {
    if (client && typeof client.release === 'function') {
      client.release();
    }
    try {
      await closePool();
      console.log('Database pool closed.');
    } catch (closeError) {
      console.error('Error closing database pool:', closeError);
      exitCode = 1;
    }
    process.exit(exitCode);
  }
}

runMigrations();
