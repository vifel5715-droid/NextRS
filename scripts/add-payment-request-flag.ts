/**
 * ARCH: One-time schema + data migration (run via `npm run migrate:payment-flag`).
 *
 * Payment requests created through "Create Payment Request" now follow
 * Requestor -> Manager -> AP Officer, with no Stockroom or Purchaser step.
 * They are marked by urgent_requests.is_payment_request. This script:
 *   1. adds the columns (is_payment_request, forms.received_by; idempotent);
 *   2. flags existing requests that can only have come from that form — still
 *      waiting on Stockroom, with every item already priced and routed as a
 *      payment_request (a Purchaser can only route items after Stockroom);
 *   3. for those already approved by a Manager, marks Stockroom "not_required"
 *      so they reach the AP Officer.
 * Safe to re-run. Run it BEFORE deploying/starting the build that reads the column.
 */
import { Pool } from "pg";
import { env } from "../src/lib/env";

async function main() {
  const pool = new Pool({ connectionString: env.DATABASE_URL });
  try {
    await pool.query("ALTER TABLE urgent_requests ADD COLUMN IF NOT EXISTS is_payment_request BOOLEAN NOT NULL DEFAULT FALSE");
    // Payment processing status (AP Officer) + its change history.
    await pool.query("ALTER TABLE urgent_requests ADD COLUMN IF NOT EXISTS payment_status TEXT NOT NULL DEFAULT 'pending'");
    await pool.query("ALTER TABLE urgent_requests ADD COLUMN IF NOT EXISTS payment_status_changed_by UUID");
    await pool.query("ALTER TABLE urgent_requests ADD COLUMN IF NOT EXISTS payment_status_changed_at TEXT");
    await pool.query(`
      CREATE TABLE IF NOT EXISTS payment_request_status_history (
        id SERIAL PRIMARY KEY,
        urgent_request_id INTEGER NOT NULL REFERENCES urgent_requests(id) ON DELETE CASCADE,
        previous_status TEXT NOT NULL,
        new_status TEXT NOT NULL,
        changed_by UUID NOT NULL,
        changed_at TEXT NOT NULL
      )`);
    await pool.query("ALTER TABLE urgent_requests ADD COLUMN IF NOT EXISTS payment_status_reason TEXT");
    await pool.query("ALTER TABLE payment_request_status_history ADD COLUMN IF NOT EXISTS reason TEXT");
    await pool.query("CREATE INDEX IF NOT EXISTS payment_request_status_history_request_idx ON payment_request_status_history (urgent_request_id)");
    // Optional supporting PDF on a payment request.
    await pool.query("ALTER TABLE urgent_requests ADD COLUMN IF NOT EXISTS attachment_name TEXT");
    await pool.query("ALTER TABLE urgent_requests ADD COLUMN IF NOT EXISTS attachment_data BYTEA");
    await pool.query("ALTER TABLE urgent_requests ADD COLUMN IF NOT EXISTS attachment_size INTEGER");
    // "Received by" signatory on the F-ACC-003 forms (AP Officer fills it in).
    await pool.query("ALTER TABLE payment_request_forms ADD COLUMN IF NOT EXISTS received_by TEXT");
    await pool.query("ALTER TABLE item_payment_request_forms ADD COLUMN IF NOT EXISTS received_by TEXT");

    const flagged = await pool.query(
      `UPDATE urgent_requests r
          SET is_payment_request = TRUE
        WHERE r.is_payment_request = FALSE
          AND r.stockroom_status = 'pending'
          AND EXISTS (SELECT 1 FROM urgent_request_items i WHERE i.request_id = r.id)
          AND NOT EXISTS (
            SELECT 1 FROM urgent_request_items i
             WHERE i.request_id = r.id
               AND (i.purchasing_transaction IS DISTINCT FROM 'payment_request' OR i.amount IS NULL)
          )`
    );
    const released = await pool.query(
      `UPDATE urgent_requests
          SET stockroom_status = 'not_required'
        WHERE is_payment_request = TRUE
          AND supervisor_status = 'approved'
          AND stockroom_status = 'pending'`
    );
    console.log(`Flagged ${flagged.rowCount ?? 0} existing payment request(s); released ${released.rowCount ?? 0} to the AP Officer.`);
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
