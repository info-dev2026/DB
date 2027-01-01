/* ============================================================
   scripts/add-station-name.js
   One-time safe migration: add station_name column to params table
   for grouping parameters under named analyzer stations
   (e.g. multiple gas analyzers inside the same industry).

   Run: node scripts/add-station-name.js
   ============================================================ */

require('dotenv').config();
const { sequelize } = require('../models');

(async () => {
  try {
    await sequelize.authenticate();
    console.log('✅ Connected to Postgres');

    const [existing] = await sequelize.query(`
      SELECT column_name, data_type
      FROM information_schema.columns
      WHERE table_name = 'params';
    `);
    console.log('Existing columns on params table:', existing.map((r) => r.column_name));

    await sequelize.query(`
      ALTER TABLE params
      ADD COLUMN IF NOT EXISTS station_name VARCHAR(150) DEFAULT NULL;
    `);

    console.log('✅ station_name column added to params table (or already existed)');

    const [updated] = await sequelize.query(`
      SELECT column_name, data_type
      FROM information_schema.columns
      WHERE table_name = 'params' AND column_name = 'station_name';
    `);
    console.table(updated);

    await sequelize.close();
    process.exit(0);
  } catch (e) {
    console.error('❌ Migration failed:', e.message);
    process.exit(1);
  }
})();
