import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const prefix = 'payroll:gcm:v1:';
const fields: Record<string, readonly string[]> = {
  payrollStructures: ['bankAccount', 'pan', 'uan', 'esicNo', 'amounts', 'annualCtc', 'history'],
  payrollSalaryVersions: ['amounts', 'annualCtc'],
  payrollRevisions: ['amounts', 'annualCtc', 'previousAmounts', 'arrears', 'arrearsTotal'],
  payrollRunLines: ['bank.account', 'employee.pan', 'employee.uan', 'employee.esicNo', 'line', 'tax', 'calculationSnapshot.salaryAmounts', 'calculationSnapshot.annualCtc', 'calculationSnapshot.taxReplay', 'calculationSnapshot.salarySegments'],
  payrollParallelReviews: ['report', 'resolutions', 'hrReview', 'financeReview', 'reference'],
  payrollLoans: ['principal', 'installment', 'balance', 'authorizationReference', 'disbursementReference', 'recoveryEvents'],
  payrollFilingRegister: ['liabilities', 'attempts'],
  payrollHistoricalCorrections: ['change', 'original', 'corrected', 'report', 'evidence', 'note', 'accountingReference', 'statutoryReference', 'recoveryReference'],
  payrollCalculationVersions: ['snapshot'],
  payrollCalculationVersionLines: ['snapshot'],
  payrollAccountingJournals: ['journal', 'acknowledgement.evidence'],
  payrollRuns: ['approvals.FINANCE.funding'],
  payrollControls: ['entity.bankAccount'],
  payrollPayments: ['accountSnapshot.*', 'debitAccountSnapshot'],
  payrollSettlements: ['employee.pan', 'calc', 'paymentEvidence.evidence'],
  payrollDeclarations: ['sec80C', 'sec80D', 'sec80CCD1B', 'nps80CCD2', 'homeLoanInterest', 'rentPaidAnnual', 'otherDeductions', 'otherIncome', 'prevIncome', 'prevTds', 'note'],
  payrollEmployeeQueries: ['subject', 'messages'],
};

function protectedField(collection: string, path: string): boolean {
  return fields[collection]?.some((field) => field.endsWith('.*')
    ? path.startsWith(field.slice(0, -1))
    : field === path) ?? false;
}

function readKeyring(): { active: string; keys: Map<string, Buffer> } | null {
  const raw = process.env.PAYROLL_ENCRYPTION_KEYS;
  const active = process.env.PAYROLL_ENCRYPTION_ACTIVE_KEY;
  if (!raw && !active && process.env.PAYROLL_ENCRYPTION_REQUIRED !== 'true') return null;
  let entries: unknown;
  try {
    entries = JSON.parse(raw || '');
  } catch {
    throw new Error('Payroll encryption keyring is missing or invalid.');
  }
  if (!entries || typeof entries !== 'object' || Array.isArray(entries)) throw new Error('Invalid payroll encryption keyring.');
  const keys = new Map<string, Buffer>();
  for (const [id, encoded] of Object.entries(entries)) {
    if (!/^[a-zA-Z0-9_-]{1,32}$/.test(id) || typeof encoded !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(encoded)) {
      throw new Error('Invalid payroll encryption key.');
    }
    const key = Buffer.from(encoded, 'base64');
    if (key.length !== 32 || key.toString('base64') !== encoded) throw new Error('Invalid payroll encryption key.');
    keys.set(id, key);
  }
  if (!active || !keys.has(active)) throw new Error('Payroll encryption active key is missing.');
  return { active, keys };
}

function transform(mode: 'encrypt' | 'decrypt', collection: string, id: string, record: Record<string, any>) {
  if (!Object.hasOwn(fields, collection)) return record;
  let keyring: ReturnType<typeof readKeyring> | undefined;
  const ring = () => {
    if (keyring === undefined) keyring = readKeyring();
    return keyring;
  };

  function visit(value: any, path: string): any {
    if (protectedField(collection, path)) {
      if (value === undefined || value === null || value === '') return value;
      const aad = Buffer.from(JSON.stringify([collection, id, path]));
      if (mode === 'encrypt') {
        if (typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype) return value;
        const config = ring();
        if (!config) return value;
        const iv = randomBytes(12);
        const cipher = createCipheriv('aes-256-gcm', config.keys.get(config.active)!, iv);
        cipher.setAAD(aad);
        const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
        return prefix + [config.active, iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), data.toString('base64url')].join(':');
      }
      if (typeof value !== 'string' || !value.startsWith(prefix)) return value;
      const [keyId, iv, tag, data, ...rest] = value.slice(prefix.length).split(':');
      const key = ring()?.keys.get(keyId);
      if (!key) throw new Error('Payroll data cannot be decrypted with the configured keys.');
      if (!iv || !tag || !data || rest.length || Buffer.from(iv, 'base64url').length !== 12 || Buffer.from(tag, 'base64url').length !== 16) {
        throw new Error('Invalid encrypted payroll field.');
      }
      const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
      decipher.setAAD(aad);
      decipher.setAuthTag(Buffer.from(tag, 'base64url'));
      return JSON.parse(Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8'));
    }
    if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) return value;
    return Object.fromEntries(Object.entries(value).map(([name, child]) => [name, visit(child, path ? `${path}.${name}` : name)]));
  }
  return visit(record, '');
}

export const encryptPayrollFields = (collection: string, id: string, fields: Record<string, any>) => transform('encrypt', collection, id, fields);
export const decryptPayrollFields = (collection: string, id: string, fields: Record<string, any>) => transform('decrypt', collection, id, fields);

export function assertPayrollFieldOperation(collection: string, path: string, wholeValue = false) {
  if ((!wholeValue && protectedField(collection, path)) || fields[collection]?.some((field) => path.startsWith(field + '.'))) {
    throw new Error('Encrypted payroll fields must be replaced as a whole and cannot be queried or incremented.');
  }
}

export const encryptedPayrollCollections = Object.keys(fields);

export function reencryptPayrollRecord(collection: string, id: string, record: Record<string, any>) {
  if (!readKeyring()) throw new Error('Configure an active payroll encryption key before migration.');
  return encryptPayrollFields(collection, id, decryptPayrollFields(collection, id, record));
}
