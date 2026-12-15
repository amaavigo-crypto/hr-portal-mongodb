import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {CandidateUploadPage} from './components/CandidateUploadPage.tsx';
import {OfferResponsePage} from './components/OfferResponsePage.tsx';
import {ScreeningLinkPage} from './components/ScreeningLinkPage.tsx';
import {SkillTestPage} from './components/SkillTestPage.tsx';
import '@fontsource-variable/inter';
import {CareersPublicPage} from './components/CareersPublicPage.tsx';
import {BookingPage} from './components/BookingPage.tsx';
import {FeedbackLinkPage} from './components/FeedbackLinkPage.tsx';
import {SetPasswordPage} from './components/SetPasswordPage.tsx';
import {ReferralApplyPage} from './components/ReferralApplyPage.tsx';
import './index.css';
import {watchForStaleBuild} from './utils/staleBuild';

watchForStaleBuild();

// Public candidate upload page (opened from the onboarding email). Bypasses the HR login.
const isCandidateUpload = window.location.pathname.startsWith('/onboarding/upload');
// Invitation email: choose a password on the app itself (/set-password#code=<one-time code>).
const isSetPassword = window.location.pathname.replace(/\/+$/, '') === '/set-password';
// Public offer page (opened from the offer email): /?offer=<token>.
const isOfferPage = new URLSearchParams(window.location.search).has('offer');
// Public screening page (opened from the screening email): /?screen=<token>.
const isScreenPage = new URLSearchParams(window.location.search).has('screen');
// Public skills test page (opened from the test email): /?test=<token>.
const isTestPage = new URLSearchParams(window.location.search).has('test');

// Public careers page of a company: /?careers=<address>.
const isCareersPage = new URLSearchParams(window.location.search).has('careers');

// Interview booking page for candidates: /?book=<token>. Outside interviewers' feedback page: /?feedback=<token>.
const isBookingPage = new URLSearchParams(window.location.search).has('book');
const isFeedbackPage = new URLSearchParams(window.location.search).has('feedback');
// A friend referred by an employee applies here: /?refer=<token>.
const isReferralPage = new URLSearchParams(window.location.search).has('refer');

// "Give feedback" link in an interviewer's email (/?interview=<id>): remembered here so it survives signing in.
const interviewLink = new URLSearchParams(window.location.search).get('interview') || '';
if (/^[A-Za-z0-9_-]{1,80}$/.test(interviewLink)) {
  try { sessionStorage.setItem('amaavigo_open_interview', interviewLink); window.history.replaceState({}, '', window.location.pathname); } catch { /* the person can open My interviews themselves */ }
}

// A landing page arrives pre-rendered for search engines and stays hidden; React takes over from here.
document.getElementById('root')!.removeAttribute('data-ssr');

// Installable app: the service worker keeps the app opening when there is no signal. Production only, so development is never stuck on old files.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => undefined); });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {isSetPassword ? <SetPasswordPage /> : isCandidateUpload ? <CandidateUploadPage /> : isOfferPage ? <OfferResponsePage /> : isScreenPage ? <ScreeningLinkPage /> : isTestPage ? <SkillTestPage /> : isCareersPage ? <CareersPublicPage /> : isBookingPage ? <BookingPage /> : isFeedbackPage ? <FeedbackLinkPage /> : isReferralPage ? <ReferralApplyPage /> : <App />}
  </StrictMode>,
);
