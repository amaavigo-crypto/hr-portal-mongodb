/** The site address setting: APP_URL is the one to use, the old APP_BASE_URL still works on its own. */
import assert from 'node:assert/strict';
import { envSiteUrl } from '../api/_lib/siteUrl.ts';
import { appBase } from '../api/_lib/interviewApi.ts';

const set = (url?: string, old?: string) => {
  delete process.env.APP_URL; delete process.env.APP_BASE_URL;
  if (url !== undefined) process.env.APP_URL = url;
  if (old !== undefined) process.env.APP_BASE_URL = old;
};
set(); assert.equal(envSiteUrl(), ''); assert.equal(appBase('https://saved.example.com/'), 'https://saved.example.com');
set('https://new.example.com/'); assert.equal(envSiteUrl(), 'https://new.example.com'); assert.equal(appBase('https://saved.example.com'), 'https://new.example.com');
set(undefined, 'https://old.example.com'); assert.equal(envSiteUrl(), 'https://old.example.com');
set('   ', 'https://old.example.com'); assert.equal(envSiteUrl(), 'https://old.example.com', 'an empty APP_URL= line does not hide the old name');
set('https://new.example.com', 'https://old.example.com'); assert.equal(envSiteUrl(), 'https://new.example.com', 'APP_URL wins');
console.log('site address tests passed');
