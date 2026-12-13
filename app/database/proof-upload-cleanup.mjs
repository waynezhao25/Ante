// An already-started PUT may finish after its URL expires and after a cleanup pass.
// Keep expired reservations terminal and periodically revisit their object keys.
const dueUploads = `
  SELECT upload.object_key
  FROM proof_uploads upload
  WHERE upload.expires_at <= statement_timestamp() - interval '15 minutes'
    AND COALESCE(upload.cleanup_after, upload.expires_at) <= statement_timestamp()
    AND NOT EXISTS (SELECT 1 FROM proof_media media WHERE media.object_key = upload.object_key)
  ORDER BY COALESCE(upload.cleanup_after, upload.expires_at), upload.object_key
  LIMIT $1
`;

function checkLimit(limit) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new RangeError("Cleanup batch size must be an integer from 1 to 100.");
  }
}

/** @param {import("pg").Pool} sql @returns {Promise<number>} */
export async function countExpiredProofUploads(sql, limit = 100) {
  checkLimit(limit);
  const { rows: [result] } = await sql.query(`SELECT count(*)::integer AS count FROM (${dueUploads}) due`, [limit]);
  return result.count;
}

/** @param {import("pg").Pool} sql @returns {Promise<{ object_key: string }[]>} */
export async function claimExpiredProofUploads(sql, limit = 100) {
  checkLimit(limit);
  const client = await sql.connect();
  let discard = false;
  try {
    await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    const { rows: due } = await client.query(`${dueUploads} FOR UPDATE OF upload SKIP LOCKED`, [limit]);
    // Recheck references with a fresh snapshot after acquiring the reservation locks.
    const { rows } = await client.query(`
      UPDATE proof_uploads upload
      SET cleanup_after = clock_timestamp() + interval '1 hour'
      WHERE upload.object_key = ANY($1::text[])
        AND NOT EXISTS (SELECT 1 FROM proof_media media WHERE media.object_key = upload.object_key)
      RETURNING upload.object_key
    `, [due.map(({ object_key }) => object_key)]);
    await client.query("COMMIT");
    return rows;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      discard = true;
    }
    throw error;
  } finally {
    client.release(discard);
  }
}
