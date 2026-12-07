# Temporary shared password for staging fixture accounts

This operator-only tool sets the same Firebase password on explicitly listed **synthetic test accounts**. The existing email/password screen and Firebase authentication are unchanged. No HTTP master-password endpoint, custom token issuance, or production authentication bypass exists. The shared password replaces the current password of each fixture account; it is not an alternate password for real accounts.

## Setup (one time)

1. Use a separate staging Firebase project with Email/Password authentication enabled and an isolated, staging/test-named MongoDB database. Do not copy real HR or biometric data into this sandbox. The Firebase web config is public project metadata; do not put private keys or passwords into VITE_ variables.
2. In the staging directory's .env, set FIREBASE_PROJECT_ID, FIREBASE_SERVICE_ACCOUNT_JSON, MONGODB_URI and MONGODB_DB to that isolated environment. Set VITE_STAGING_FIREBASE_CONFIG to the separate Firebase web config as one JSON value, then rebuild staging (npm run build) and restart its PM2 process. This is only necessary if staging does not already use a dedicated project. Verify normal sign-in before proceeding.
3. Create a synthetic test company and test employees through the normal admin workflow, using only reserved .test addresses, such as employee@portal.test. Use only fabricated data. In the isolated staging MongoDB database, explicitly mark the fixture company document with testFixture: true; for example, in mongosh connected to the isolated database: db.companies.updateOne({_id: "YOUR_FIXTURE_COMPANY_ID"}, {$set:{testFixture:true}}). Confirm the exact company ID and each employee's Firebase UID. Do not mark a real company.
4. In the **staging-only** .env configure the following (example placeholders; use exact synthetic UID and email):
```dotenv
STAGING_TEST_LOGIN_ENABLED=true
STAGING_TEST_FIREBASE_PROJECT_ID=your-dedicated-staging-project
STAGING_TEST_MONGODB_DB=hr_staging_test
STAGING_TEST_COMPANY_ID=your_fixture_company_id
STAGING_TEST_ACCOUNTS='[{"uid":"your-firebase-test-uid","email":"employee@portal.test"}]'
STAGING_TEST_MASTER_PASSWORD=
```
Generate a fresh high-entropy secret (for example openssl rand -hex 32) and put it directly in the private .env. Never commit or paste it into chats. The tool checks both Firebase project IDs, fixture company marker, account claims, employee identities, exact allowlist, and database name. Platform/group administrators are never eligible.

## Enable
From the staging project directory, run:
```bash
npm run test-login:check
npm run test-login:enable
```
Use each allowlisted fixture email and the configured shared password on the ordinary staging login screen. Existing fixture passwords are replaced. Real accounts keep their own passwords.

## Disable / rotate
Run npm run test-login:disable BEFORE removing configuration or setting STAGING_TEST_LOGIN_ENABLED=false. This replaces each listed account password with an independent random password and revokes refresh tokens. Already-issued Firebase ID tokens may remain valid until expiration (normally up to one hour), so do not treat this as instant session revocation. Keep the complete original allowlist until disabled. To rotate, update the secret and rerun enable. The script has no automatic expiry, is never executed during deployment, and does not modify a production account. A mid-operation provider failure can leave a partial update; retry with the same configuration. Do not use the shared password on any real account or use a shared production Firebase project/database.
