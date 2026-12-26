/**
 * ARCH: One-time data migration (run via `npm run migrate:skip-purchaser`).
 *
 * Payment (reimbursement) requests no longer pass through the Purchaser
 * stage: Manager approval hands them straight to the AP Officer. Requests
 * that were approved by a Supervisor/Manager before that change are still
 * sitting at purchaser_status = 'pending', so they never reach the AP queue.
 * This marks that step approved for them. Idempotent — safe to re-run.
 * Declined requests are left untouched.
 */
import { Pool } from "pg";
import { env } from "../src/lib/env";

async function main() {
  const pool = new Pool({ connectionString: env.DATABASE_URL });
  try {
    const result = await pool.query(
      `UPDATE reimbursement_requests
          SET purchaser_status = 'approved',
              purchaser_approved_at = COALESCE(purchaser_approved_at, supervisor_approved_at)
        WHERE supervisor_status = 'approved'
          AND purchaser_status = 'pending'`
    );
    console.log(`Moved ${result.rowCount ?? 0} reimbursement request(s) to the AP Officer queue.`);
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
