/* ============================================================
   scripts/add-password-protected.js
   One-time safe migration: add password_protected column to sites table
   so Admin can toggle whether an industry URL requires a passcode.

   Run: node scripts/add-password-protected.js
   ============================================================ */

require('dotenv').config();
const { sequelize } = require('../models');

(async () => {
  try {
    await sequelize.authenticate();
    console.log('✅ Connected to Postgres');

    await sequelize.query(`
      ALTER TABLE sites
      ADD COLUMN IF NOT EXISTS password_protected BOOLEAN NOT NULL DEFAULT TRUE;
    `);

    console.log('✅ password_protected column added to sites table (or already existed)');

    const [updated] = await sequelize.query(`
      SELECT column_name, data_type, column_default
      FROM information_schema.columns
      WHERE table_name = 'sites' AND column_name = 'password_protected';
    `);
    console.table(updated);

    await sequelize.close();
    process.exit(0);
  } catch (e) {
    console.error('❌ Migration failed:', e.message);
    process.exit(1);
  }
})();
