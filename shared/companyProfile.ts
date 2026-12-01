/**
 * What a company tells us about itself when it registers: the contact mobile number, the head office, the branches and the GSTIN.
 * Pure TypeScript, used by the registration screens, the Administration screen and the server, so every place applies the same rules.
 */
import { getCountries, getCountryCallingCode, isPossiblePhoneNumber, type CountryCode } from 'libphonenumber-js';

export interface Country { code: string; name: string; dial: string }

let countryCache: Country[] | null = null;
/** Every country with its dialling code, sorted by name. */
export function countries(): Country[] {
  if (countryCache) return countryCache;
  const names = new Intl.DisplayNames(['en'], { type: 'region' });
  countryCache = getCountries()
    .map((code) => ({ code: String(code), name: names.of(code) || String(code), dial: `+${getCountryCallingCode(code)}` }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return countryCache;
}
export const countryByCode = (code: string) => countries().find((c) => c.code === code);
export const countryName = (code: string) => countryByCode(code)?.name || code;

/** Indian states and union territories with their GST state codes (the first two digits of a GSTIN). */
export const INDIAN_STATES: { code: string; name: string }[] = [
  ['35', 'Andaman and Nicobar Islands'], ['37', 'Andhra Pradesh'], ['12', 'Arunachal Pradesh'], ['18', 'Assam'], ['10', 'Bihar'], ['04', 'Chandigarh'],
  ['22', 'Chhattisgarh'], ['26', 'Dadra and Nagar Haveli and Daman and Diu'], ['07', 'Delhi'], ['30', 'Goa'], ['24', 'Gujarat'], ['06', 'Haryana'],
  ['02', 'Himachal Pradesh'], ['01', 'Jammu and Kashmir'], ['20', 'Jharkhand'], ['29', 'Karnataka'], ['32', 'Kerala'], ['38', 'Ladakh'],
  ['31', 'Lakshadweep'], ['23', 'Madhya Pradesh'], ['27', 'Maharashtra'], ['14', 'Manipur'], ['17', 'Meghalaya'], ['15', 'Mizoram'], ['13', 'Nagaland'],
  ['21', 'Odisha'], ['34', 'Puducherry'], ['03', 'Punjab'], ['08', 'Rajasthan'], ['11', 'Sikkim'], ['33', 'Tamil Nadu'], ['36', 'Telangana'],
  ['16', 'Tripura'], ['09', 'Uttar Pradesh'], ['05', 'Uttarakhand'], ['19', 'West Bengal'],
].map(([code, name]) => ({ code, name }));
export const stateCode = (name: string) => INDIAN_STATES.find((s) => s.name === name)?.code || '';

export interface Phone { country: string; number: string }
export interface Address { address: string; city: string; state: string; country: string; pincode: string }
export interface Branch extends Address {
  id: string;
  name: string;
  phone?: Phone;
  email?: string;
  /** Set only when HR or the company admin chose to use this branch as a leave location. */
  leaveLocationId?: string;
}
export interface CompanyProfile {
  mobile: Phone;
  headOffice: Address;
  branches: Branch[];
  gstin: string;
}

export const MAX_BRANCHES = 100;
export const emptyAddress = (country = 'IN'): Address => ({ address: '', city: '', state: '', country, pincode: '' });
export const emptyProfile = (): CompanyProfile => ({ mobile: { country: 'IN', number: '' }, headOffice: emptyAddress(), branches: [], gstin: '' });

const text = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/**
 * Title case for branch names. Only words typed entirely in small letters get a capital, so "navi mumbai" becomes
 * "Navi Mumbai" while "BKC", "iMobile" or "McKinsey Park" stay as typed. (Company names are never changed.)
 */
export function branchNameCase(input: string): string {
  return text(input, 100)
    .split(' ')
    .map((w) => (w && w === w.toLowerCase() ? w.split(/([-'’.()/])/).map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join('') : w))
    .join(' ');
}

export function cleanPhone(p: any): Phone {
  return { country: text(p?.country, 2).toUpperCase() || 'IN', number: String(p?.number ?? '').replace(/[^\d]/g, '').slice(0, 15) };
}
export const fullPhone = (p?: Phone) => (p?.number ? `${countryByCode(p.country)?.dial || ''} ${p.number}`.trim() : '');

export function phoneProblem(p: Phone): string {
  if (!p.number) return 'Enter a mobile number.';
  if (!countryByCode(p.country)) return 'Choose a country code.';
  if (p.country === 'IN' && !/^[6-9]\d{9}$/.test(p.number)) return 'Enter a 10 digit Indian mobile number.';
  return isPossiblePhoneNumber(p.number, p.country as CountryCode) ? '' : 'This number is not the right length for the chosen country.';
}
/** A branch contact number may be a landline, so only the length is checked. */
export function contactPhoneProblem(p: Phone): string {
  if (!countryByCode(p.country)) return 'Choose a country code.';
  return /^\d{6,15}$/.test(p.number) ? '' : 'Enter 6 to 15 digits, or leave it empty.';
}

export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const GSTIN_PATTERN = /^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/;

export type Problems = Record<string, string>;

export function addressProblems(a: Address, prefix: string): Problems {
  const out: Problems = {};
  if (a.address.length < 3) out[`${prefix}.address`] = 'Enter the address.';
  if (!a.city) out[`${prefix}.city`] = 'Enter the city.';
  if (!countryByCode(a.country)) out[`${prefix}.country`] = 'Choose the country.';
  if (!a.state) out[`${prefix}.state`] = a.country === 'IN' ? 'Choose the state.' : 'Enter the state or province.';
  else if (a.country === 'IN' && !stateCode(a.state)) out[`${prefix}.state`] = 'Choose the state from the list.';
  if (!a.pincode) out[`${prefix}.pincode`] = 'Enter the pincode.';
  else if (a.country === 'IN' ? !/^[1-9]\d{5}$/.test(a.pincode) : !/^[A-Za-z0-9][A-Za-z0-9 -]{1,11}$/.test(a.pincode)) {
    out[`${prefix}.pincode`] = a.country === 'IN' ? 'An Indian pincode has 6 digits.' : 'Use 2 to 12 letters, numbers, spaces or hyphens.';
  }
  return out;
}

export function cleanAddress(a: any): Address {
  return {
    address: text(a?.address, 250), city: text(a?.city, 80), state: text(a?.state, 80),
    country: text(a?.country, 2).toUpperCase(), pincode: text(a?.pincode, 12).toUpperCase(),
  };
}

export function cleanBranch(b: any, id: string): Branch {
  const phone = cleanPhone(b?.phone);
  const email = text(b?.email, 200).toLowerCase();
  const out: Branch = { id, name: branchNameCase(b?.name), ...cleanAddress(b) };
  if (phone.number) out.phone = phone;
  if (email) out.email = email;
  if (b?.leaveLocationId) out.leaveLocationId = text(b.leaveLocationId, 60);
  return out;
}

export function branchProblems(branches: Branch[]): Problems {
  const out: Problems = {};
  if (branches.length > MAX_BRANCHES) out.branches = `You can add up to ${MAX_BRANCHES} branches.`;
  const seen = new Set<string>();
  branches.forEach((b, i) => {
    const p = `branches.${i}`;
    if (!b.name) out[`${p}.name`] = 'Enter the branch name.';
    else if (seen.has(b.name.toLowerCase())) out[`${p}.name`] = 'Another branch already has this name.';
    seen.add(b.name.toLowerCase());
    Object.assign(out, addressProblems(b, p));
    if (b.phone?.number) { const e = contactPhoneProblem(b.phone); if (e) out[`${p}.phone`] = e; }
    if (b.email && !EMAIL_PATTERN.test(b.email)) out[`${p}.email`] = 'Enter a valid email, or leave it empty.';
  });
  return out;
}

export function gstinProblem(gstin: string, headOffice: Address): string {
  if (!gstin) return '';
  if (!GSTIN_PATTERN.test(gstin)) return 'A GSTIN has 15 characters, for example 27ABCDE1234F1Z5.';
  if (headOffice.country === 'IN' && stateCode(headOffice.state) && gstin.slice(0, 2) !== stateCode(headOffice.state)) {
    return `This GSTIN belongs to another state. For ${headOffice.state} it starts with ${stateCode(headOffice.state)}.`;
  }
  return '';
}

/** Cleans whatever arrived and lists every problem, keyed by the box it belongs to. `newId` names branches that have none. */
export function checkProfile(input: any, newId: (i: number) => string): { profile: CompanyProfile; problems: Problems } {
  const seen = new Set<string>();
  const branches = (Array.isArray(input?.branches) ? input.branches : []).slice(0, MAX_BRANCHES + 1).map((b: any, i: number) => {
    let id = text(b?.id, 60).replace(/[^A-Za-z0-9_-]/g, '');
    if (!id || seen.has(id)) id = newId(i);
    seen.add(id);
    return cleanBranch(b, id);
  });
  const profile: CompanyProfile = {
    mobile: cleanPhone(input?.mobile), headOffice: cleanAddress(input?.headOffice), branches,
    gstin: text(input?.gstin, 15).toUpperCase(),
  };
  const problems: Problems = { ...addressProblems(profile.headOffice, 'headOffice'), ...branchProblems(profile.branches) };
  const m = phoneProblem(profile.mobile);
  if (m) problems.mobile = m;
  const g = gstinProblem(profile.gstin, profile.headOffice);
  if (g) problems.gstin = g;
  return { profile, problems };
}
