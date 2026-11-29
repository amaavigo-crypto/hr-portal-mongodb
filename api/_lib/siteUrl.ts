/**
 * The public address of this app, as set on the server, without a trailing slash. '' when it is not set.
 * APP_URL is the setting to use. APP_BASE_URL is still read, so servers that only have the old name keep working.
 */
export const envSiteUrl = (): string => ((process.env.APP_URL || '').trim() || (process.env.APP_BASE_URL || '').trim()).replace(/\/+$/, '');
