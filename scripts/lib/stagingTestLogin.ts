/** No authentication bypass: only the operator CLI uses this guard before changing fixture passwords. */
export interface FixtureAccount { uid: string; email: string }
export interface FixtureConfig { projectId: string; companyId: string; dbName: string; accounts: FixtureAccount[]; password: string }
const fixtureEmail = /^[a-z0-9._+-]+@[a-z0-9.-]+\.test$/;
const fail = (message: string): never => { throw new Error(message); };
export function fixtureConfig(env: Record<string, string | undefined>, defaultProject: string, revoke = false): FixtureConfig {
  if (env.STAGING_TEST_LOGIN_ENABLED !== 'true') fail('Test login is disabled.');
  const projectId = env.STAGING_TEST_FIREBASE_PROJECT_ID?.trim() || '';
  const companyId = env.STAGING_TEST_COMPANY_ID?.trim() || '';
  const dbName = env.STAGING_TEST_MONGODB_DB?.trim() || '';
  if (!projectId || projectId === defaultProject || env.FIREBASE_PROJECT_ID !== projectId) fail('Use a dedicated staging Firebase project, never the default project.');
  if (!env.MONGODB_URI || !dbName || env.MONGODB_DB !== dbName || !/(?:^|[_-])(?:test|staging)(?:$|[_-])/i.test(dbName)) fail('Use a dedicated explicitly named staging/test MongoDB database.');
  if (!companyId || companyId.length > 128 || !/^[a-zA-Z0-9_-]+$/.test(companyId)) fail('Set the isolated fixture company ID.');
  let client: any, serviceAccount: any, accounts: any;
  try {
    client = JSON.parse(env.VITE_STAGING_FIREBASE_CONFIG || '');
    const raw = env.FIREBASE_SERVICE_ACCOUNT_JSON || '';
    serviceAccount = JSON.parse(raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8'));
    accounts = JSON.parse(env.STAGING_TEST_ACCOUNTS || '');
  } catch { fail('Invalid staging client configuration, service account, or fixture allowlist JSON.'); }
  if (client?.projectId !== projectId || serviceAccount?.project_id !== projectId || !client.apiKey || !client.appId || !client.authDomain) fail('Staging browser and service account must belong to the dedicated staging project.');
  if (!Array.isArray(accounts) || !accounts.length || accounts.length > 50) fail('Allowlist must contain 1–50 explicitly designated test accounts.');
  const seenIds = new Set<string>(), seenEmails = new Set<string>();
  const verified: FixtureAccount[] = [];
  for (const a of accounts) {
    if (typeof a?.uid !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(a.uid) || typeof a.email !== 'string' || a.email.length > 200 || !fixtureEmail.test(a.email)) fail('Each account needs an exact Firebase UID and a synthetic lowercase .test email.');
    if (seenIds.has(a.uid) || seenEmails.has(a.email)) fail('Duplicate fixture account.');
    seenIds.add(a.uid); seenEmails.add(a.email); verified.push({uid:a.uid,email:a.email});
  }
  const password = env.STAGING_TEST_MASTER_PASSWORD || '';
  if (!revoke && (password.length < 32 || password.length > 128 || !/^[\x21-\x7e]+$/.test(password))) fail('Use a random 32–128 character printable ASCII staging password.');
  return {projectId,companyId,dbName,accounts:verified,password};
}
export function assertFixtureUser(target: FixtureAccount, companyId: string, user: any, employee: any, company: any, revoke = false): void {
  if (company?.testFixture !== true || (!revoke && company.status !== 'ACTIVE')) fail('Company must be explicitly marked as an isolated synthetic test fixture.');
  const claims = user?.customClaims || {};
  if (user?.uid !== target.uid || user?.email !== target.email || (!revoke && user.disabled) || claims.cid !== companyId || (!revoke && claims.cs !== 'ACTIVE') || claims.pa || claims.ga || claims.aid || claims.hid) fail('Firebase identity is not an eligible fixture account.');
  if (employee?.authUid !== target.uid || employee?.email !== target.email || employee?.companyId !== companyId || (!revoke && employee.active !== true)) fail('Employee identity does not match the fixture allowlist.');
}
