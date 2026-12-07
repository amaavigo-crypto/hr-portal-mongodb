# Office biometric attendance pilot

The VPS cannot reach a private office IP. Run the read-only Node 22 connector on one always-on office computer on the same LAN. Do not expose port 4370 publicly. No fingerprint templates or device passwords are uploaded. Use a dedicated company attendance API key (Leave & Attendance device settings). No automatic payroll or web-attendance writes: the device reported undefined directions, so first arrival is factual and paired duration is estimated only.

## Windows setup (no commands)

In the portal, open Leave & Attendance → Manage → Settings → Attendance import. Download Windows connector, extract all files to a private local folder, and double-click Start Biometric Connector.cmd. The browser opens a local-only setup screen. Enter IP, port, portal URL and the dedicated attendance key, test, sync now or start automatic sync. Node.js 22 LTS is required. Keep the launcher open; credentials stay in process memory, so re-enter them after restarting. The local offline queue is persisted; protect it with OS permissions. Do not run another connector concurrently.

## Optional Windows PowerShell setup
```powershell
cd connectors/biometric
npm install
$env:BIO_IP = "YOUR_DEVICE_IP"
$env:BIO_PORT = "4370"
npm run test:device
$env:BIO_PORTAL_URL = "https://YOUR-STAGING-PORTAL"
$env:BIO_API_KEY = "YOUR_DEDICATED_ATTENDANCE_KEY"
$env:BIO_LOOKBACK_DAYS = "30"
node sync.cjs --once
npm start
```

Test outside peak punching hours. Compare user count, scan count and newest timestamp against the proven Python test (UTC versus IST); Node library and firmware compatibility must be verified locally. The connector reads the full buffer each cycle but queues unsent scans only in the configured lookback; never deletes device logs. Protect the state file with OS permissions; use one instance. Configure Windows Task Scheduler to start at boot and restart on failure with the connector working directory and protected environment configuration. Default interval is 30 minutes after each cycle. Pending scans persist on network/API failure. Never share the key or state file. Key rotation requires a reviewed mapping migration because device identity is keyed to the key ID.

## HR workflow
1. After one successful sync, go to Leave & Attendance device settings and confirm device-to-employee mappings, with an effective date no earlier than verified enrollment. Historical ID reuse must be checked.
2. Home dashboard shows active employee counts, first arrivals, no scans, unmatched scans and last sync. No scan is not an absence.
3. Employee → Reports → Biometric Attendance Report: fetch date range, filter employee/department and optional scan time, download Excel/PDF/CSV. Max 93 days. Excel and PDF include daily and raw tables; CSV daily unless time filter used. No scan days not inferred; odd or closely spaced scans require review. Overnight shifts and missing punches are not resolved automatically.
4. Compare against vendor reports and manual checks. Do not use for payroll before validated direction, overnight and finalized-period policies. Existing attendance/payroll unaffected.

Only company-scoped authenticated keys and HR/report permissions are accepted. No tenant dashboard appears until a device syncs. Raw data retained; define retention and employee notice before rollout. Revocation stops future sync.
