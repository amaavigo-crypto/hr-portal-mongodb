/**
 * Turns Firebase's "set your password" link into a link to the app's own page (/set-password).
 * Firebase still issues and checks the one-time code; only the page the person lands on is ours.
 */
export function appPasswordLink(firebaseLink: string, origin: string): string {
  try {
    const code = new URL(firebaseLink).searchParams.get('oobCode');
    const site = new URL(origin);
    if (!code) return firebaseLink;
    // never send the code over plain http, except on a developer's own machine
    if (!['localhost', '127.0.0.1'].includes(site.hostname)) site.protocol = 'https:';
    // after "#" the code stays in the browser: it is not written to server or proxy logs
    return `${site.origin}/set-password#code=${encodeURIComponent(code)}`;
  } catch {
    return firebaseLink;
  }
}
