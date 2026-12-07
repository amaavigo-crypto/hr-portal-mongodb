/** Operator-only password setup. There is no master-password HTTP endpoint or token minting. */
import { randomBytes } from 'node:crypto';
import { adminApp, adminAuth, adminDb } from '../api/_lib/firebaseAdmin.js';
import defaultFirebase from '../firebase-applet-config.json';
import { fixtureConfig, assertFixtureUser } from './lib/stagingTestLogin.js';

async function main() {
  const args = process.argv.slice(2);
  if (args.length !== 1 || !['--apply','--revoke','--check'].includes(args[0])) throw new Error('Choose --check, --apply, or --revoke.');
  const revoke = args[0] === '--revoke';
  const config = fixtureConfig(process.env, defaultFirebase.projectId, revoke);
  if (adminApp().options.projectId !== config.projectId) throw new Error('Firebase project mismatch.');
  const auth = adminAuth(), db = adminDb();
  const company = (await db.collection('companies').doc(config.companyId).get()).data();
  // Preflight every account before any password writes.
  for (const target of config.accounts) {
    const [user, employee] = await Promise.all([auth.getUser(target.uid),db.collection('employees').doc(target.uid).get()]);
    assertFixtureUser(target, config.companyId, user, employee.data(), company, revoke);
  }
  console.log('Validated '+config.accounts.length+' isolated fixture account(s).');
  if (args[0] === '--check') return;
  let done=0;
  for (const target of config.accounts) {
    try {
      // Re-check identity immediately before modifying it.
      const [user,employee,currentCompany] = await Promise.all([auth.getUser(target.uid),db.collection('employees').doc(target.uid).get(),db.collection('companies').doc(config.companyId).get()]);
      assertFixtureUser(target,config.companyId,user,employee.data(),currentCompany.data(),revoke);
      await auth.updateUser(target.uid,{password:revoke?randomBytes(48).toString('base64url'):config.password});
      await auth.revokeRefreshTokens(target.uid);
      done++;
    } catch {
      throw new Error('Stopped after '+done+' completed account(s). Check fixture state and retry the same operation; the current account may already have been updated.');
    }
  }
  console.log(revoke?'Shared fixture password removed and refresh tokens revoked.':'Fixture password applied; use the normal Firebase login screen.');
}
main().then(()=>process.exit(0)).catch(err=>{console.error('[staging test login]',err instanceof Error && !('code' in err) ? err.message : 'Operation failed; check staging credentials and fixture accounts.');process.exit(1);});
