import assert from 'node:assert/strict';
import {fixtureConfig,assertFixtureUser} from '../scripts/lib/stagingTestLogin.js';
const target={uid:'test-user-1',email:'employee@portal.test'};
const env={STAGING_TEST_LOGIN_ENABLED:'true',STAGING_TEST_FIREBASE_PROJECT_ID:'separate-stage',FIREBASE_PROJECT_ID:'separate-stage',STAGING_TEST_COMPANY_ID:'fixture',STAGING_TEST_MONGODB_DB:'hr_staging_test',MONGODB_DB:'hr_staging_test',MONGODB_URI:'mongodb://localhost',VITE_STAGING_FIREBASE_CONFIG:JSON.stringify({projectId:'separate-stage',apiKey:'test',appId:'test',authDomain:'test'}),FIREBASE_SERVICE_ACCOUNT_JSON:JSON.stringify({project_id:'separate-stage'}),STAGING_TEST_ACCOUNTS:JSON.stringify([target]),STAGING_TEST_MASTER_PASSWORD:'a'.repeat(40)};
assert.equal(fixtureConfig(env,'live').accounts[0].uid,target.uid);
for(const patch of [
 {STAGING_TEST_LOGIN_ENABLED:'false'},{FIREBASE_PROJECT_ID:'live'},{MONGODB_DB:'live'},{STAGING_TEST_MONGODB_DB:'live',MONGODB_DB:'live'},{STAGING_TEST_MASTER_PASSWORD:'weak'},{STAGING_TEST_ACCOUNTS:'[]'},{STAGING_TEST_ACCOUNTS:JSON.stringify([{...target,email:'employee@real.com'}])},{STAGING_TEST_ACCOUNTS:JSON.stringify([target,target])},{VITE_STAGING_FIREBASE_CONFIG:'{"projectId":"live"}'},{FIREBASE_SERVICE_ACCOUNT_JSON:'{"project_id":"live"}'}
]) assert.throws(()=>fixtureConfig({...env,...patch},'live'));
assert.throws(()=>fixtureConfig(env,'separate-stage'));
assert.equal(fixtureConfig({...env,STAGING_TEST_MASTER_PASSWORD:''},'live',true).password,'');
const user={...target,disabled:false,customClaims:{cid:'fixture',cs:'ACTIVE'}};
const employee={authUid:target.uid,email:target.email,companyId:'fixture',active:true};
const company={testFixture:true,status:'ACTIVE'};
assert.doesNotThrow(()=>assertFixtureUser(target,'fixture',user,employee,company));
assert.throws(()=>assertFixtureUser(target,'fixture',user,employee,{...company,testFixture:false}));
assert.throws(()=>assertFixtureUser(target,'fixture',{...user,disabled:true},employee,company));
assert.throws(()=>assertFixtureUser(target,'fixture',{...user,customClaims:{...user.customClaims,pa:true}},employee,company));
assert.throws(()=>assertFixtureUser(target,'fixture',{...user,customClaims:{...user.customClaims,ga:true}},employee,company));
assert.throws(()=>assertFixtureUser(target,'fixture',user,{...employee,companyId:'other'},company));
assert.throws(()=>assertFixtureUser(target,'fixture',{...user,email:'other@portal.test'},employee,company));
console.log('staging test login guard tests passed');
