/** Re-encrypt a single company's MongoDB payroll fields with the active key. Dry run by default. */
import { mongoDb } from '../api/_lib/mongoFirestore.js';
import { encryptedPayrollCollections, reencryptPayrollRecord } from '../api/_lib/payrollFieldEncryption.js';

const [, , companyId, mode] = process.argv;
if (!companyId || !/^[a-zA-Z0-9_-]{1,128}$/.test(companyId) || (mode && mode !== '--apply')) {
  throw new Error('Usage: tsx --env-file=.env scripts/reencrypt-payroll.ts COMPANY_ID [--apply]');
}
if (!process.env.MONGODB_URI || !process.env.MONGODB_DB || !process.env.PAYROLL_ENCRYPTION_ACTIVE_KEY) {
  throw new Error('Set the target MongoDB URI, database name and active payroll encryption key.');
}
const db = mongoDb();
const company = await db.collection('companies').doc(companyId).get();
if (!company.exists) throw new Error('Company is missing from the specified database.');

for (const name of encryptedPayrollCollections) {
  const collection = await db.col(name);
  let examined = 0;
  let changed = 0;
  for await (const record of collection.find({ companyId })) {
    const { _id, ...fields } = record;
    const encrypted = reencryptPayrollRecord(name, String(_id), fields);
    examined++;
    if (JSON.stringify(fields) === JSON.stringify(encrypted)) continue;
    if (mode === '--apply') {
      // Match the entire original document to avoid overwriting any concurrent change.
      const result = await collection.replaceOne({ _id, companyId, $expr: { $eq: ['$$ROOT', { $literal: record }] } }, { _id, ...encrypted });
      if (result.matchedCount !== 1) throw new Error(`${name} changed during migration. Stop competing writers and rerun.`);
    }
    changed++;
  }
  console.log(`${name}: ${examined} examined, ${changed} ${mode === '--apply' ? 'rewritten' : 'would be rewritten'}`);
}
process.exit(0);
