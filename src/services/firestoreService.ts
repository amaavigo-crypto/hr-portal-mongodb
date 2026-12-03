import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  onSnapshot,
} from './dataStore';
import { db } from './firebase';
import { getCompanyId, tryGetCompanyId } from './tenant';
import { ensurePersistentMedia } from './mediaStorage';
import {
  DocumentMaster,
  DocumentVersion,
  AuditLogEntry,
  AcknowledgementRecord,
  EmailNotification,
  DocumentSuggestion,
  User,
  UserRole,
} from '../types';

// Collection references
const EMPLOYEES_COLLECTION = 'employees';
const DOCS_COLLECTION = 'documents';
const VERSIONS_COLLECTION = 'versions';
const AUDIT_COLLECTION = 'auditLogs';
const ACKS_COLLECTION = 'acknowledgments';
const NOTIFS_COLLECTION = 'notifications';
const SUGGESTIONS_COLLECTION = 'documentSuggestions';

// Helper to strip undefined values so Firestore does not reject writes
function cleanDeep<T>(obj: T): T {
  if (obj === null || obj === undefined) return obj;
  if (Array.isArray(obj)) {
    return obj.map(cleanDeep) as unknown as T;
  }
  if (typeof obj === 'object') {
    const cleaned: any = {};
    for (const [key, value] of Object.entries(obj)) {
      if (value !== undefined) {
        cleaned[key] = cleanDeep(value);
      }
    }
    return cleaned;
  }
  return obj;
}

/** Strips undefined values and stamps the signed-in user's company on the top-level record. */
function cleanFirestoreData<T>(obj: T): T {
  const out: any = cleanDeep(obj);
  const companyId = tryGetCompanyId();
  if (companyId && out && typeof out === 'object' && !Array.isArray(out)) out.companyId = companyId;
  return out;
}

/** Every list/subscribe query is limited to the signed-in user's company (the Firestore rules require it). */
function scoped(name: string) {
  return query(collection(db, name), where('companyId', '==', getCompanyId()));
}

export const firestoreService = {
  // Parse raw Firestore document into typed User profile

  // Parse any Firestore employee document safely and robustly
  parseEmployeeDoc(d: any): User {
    const data = (typeof d?.data === 'function' ? d.data() : d) || {};
    const docId = data.id || d?.id || data.empId || data.loginId || 'EMP';

    const rawRole = (data.role || '').toString().toUpperCase().trim();
    const rawLoginId = (data.loginId || data.empId || docId || '').toString().toUpperCase().trim();
    const rawTitle = (data.title || data.designation || '').toString().toUpperCase();
    const rawDept = (data.departmentName || data.department || data.departmentId || '').toString().toUpperCase();
    const lowerDocId = String(docId).toLowerCase();

    // Explicit database role is respected with highest priority
    let role = UserRole.EMPLOYEE;
    if (rawRole === 'EMPLOYEE') {
      role = UserRole.EMPLOYEE;
    } else if (rawRole === 'CREATOR' || rawRole === 'HR' || rawRole === 'AUTHOR') {
      role = UserRole.CREATOR;
    } else if (rawRole === 'REVIEWER' || rawRole === 'APPROVER') {
      role = UserRole.REVIEWER;
    } else if (
      rawRole.includes('CREATOR') ||
      rawRole.includes('HR') ||
      lowerDocId.includes('creator') ||
      rawLoginId.startsWith('HR') ||
      rawLoginId === 'CREATOR' ||
      rawDept.includes('HUMAN RESOURCES') ||
      rawTitle.includes('HR POLICY') ||
      rawTitle.includes('CREATOR')
    ) {
      role = UserRole.CREATOR;
    } else if (
      rawRole.includes('REVIEWER') ||
      rawRole.includes('APPROVER') ||
      lowerDocId.includes('reviewer') ||
      rawLoginId.startsWith('REV') ||
      rawLoginId === 'APPROVER' ||
      rawLoginId === 'REVIEWER' ||
      rawTitle.includes('GOVERNANCE APPROVER')
    ) {
      role = UserRole.REVIEWER;
    }

    const empId = data.empId || data.employeeId || data.loginId || docId;
    const loginId = data.loginId || data.empId || data.employeeId || docId;
    const name =
      data.name ||
      data.fullName ||
      data.employeeName ||
      (role === UserRole.CREATOR ? 'HR Creator' : role === UserRole.REVIEWER ? 'Approver' : 'Employee');
    const email =
      data.email ||
      (empId ? `${String(empId).toLowerCase()}@amaavigo.com` : 'employee@amaavigo.com');

    const isActive =
      data.active !== false &&
      String(data.active).toLowerCase() !== 'false' &&
      data.status !== 'INACTIVE' &&
      data.status !== 'inactive';

    return {
      ...data,
      id: docId,
      empId: String(empId),
      loginId: String(loginId),
      name,
      email: String(email).trim(),
      role,
      title:
        data.title ||
        data.designation ||
        (role === UserRole.CREATOR
          ? 'HR Policy & Governance Lead'
          : role === UserRole.REVIEWER
          ? 'VP of Human Resources & Governance'
          : 'Staff Member'),
      departmentName:
        data.departmentName ||
        data.department ||
        (role === UserRole.CREATOR || role === UserRole.REVIEWER
          ? 'Human Resources'
          : 'Operations'),
      companyName: data.companyName || '',
      active: isActive,
      avatar: data.avatar || data.avatarUrl,
    } as User;
  },

  // Employees & Users Directory & Records
  async getEmployees(): Promise<User[]> {
    try {
      const empSnap = await getDocs(scoped(EMPLOYEES_COLLECTION));
      const seen = new Set<string>();
      const users: User[] = [];

      for (const d of empSnap.docs) {
        const user = this.parseEmployeeDoc(d);
        const docKey = (user.empId || user.loginId || user.id || user.email).toUpperCase().trim();
        if (seen.has(docKey)) continue;
        seen.add(docKey);
        users.push(user);
      }

      return users;
    } catch (e) {
      console.warn('[Firestore] Error getting employees directory:', e);
      return [];
    }
  },

  // Find a specific user in Firestore directly in real-time (instant fallback for newly created DB employees)
  async findEmployeeInDatabase(identifier: string): Promise<User | null> {
    if (!identifier) return null;
    const cleanId = identifier.trim();
    const upperId = cleanId.toUpperCase();
    const lowerId = cleanId.toLowerCase();

    try {
      // 1. Direct document lookup by ID
      const directRef = doc(db, EMPLOYEES_COLLECTION, cleanId);
      const directSnap = await getDoc(directRef);
      if (directSnap.exists()) {
        return this.parseEmployeeDoc(directSnap);
      }

      if (upperId !== cleanId) {
        const upperRef = doc(db, EMPLOYEES_COLLECTION, upperId);
        const upperSnap = await getDoc(upperRef);
        if (upperSnap.exists()) {
          return this.parseEmployeeDoc(upperSnap);
        }
      }

      // 2. Query by empId
      const empQ = query(scoped(EMPLOYEES_COLLECTION), where('empId', '==', cleanId));
      const empSnap = await getDocs(empQ);
      if (!empSnap.empty) {
        return this.parseEmployeeDoc(empSnap.docs[0]);
      }
      if (upperId !== cleanId) {
        const upperEmpQ = query(scoped(EMPLOYEES_COLLECTION), where('empId', '==', upperId));
        const upperEmpSnap = await getDocs(upperEmpQ);
        if (!upperEmpSnap.empty) {
          return this.parseEmployeeDoc(upperEmpSnap.docs[0]);
        }
      }

      // 3. Query by loginId
      const loginQ = query(scoped(EMPLOYEES_COLLECTION), where('loginId', '==', cleanId));
      const loginSnap = await getDocs(loginQ);
      if (!loginSnap.empty) {
        return this.parseEmployeeDoc(loginSnap.docs[0]);
      }
      if (upperId !== cleanId) {
        const upperLoginQ = query(scoped(EMPLOYEES_COLLECTION), where('loginId', '==', upperId));
        const upperLoginSnap = await getDocs(upperLoginQ);
        if (!upperLoginSnap.empty) {
          return this.parseEmployeeDoc(upperLoginSnap.docs[0]);
        }
      }

      // 4. Query by email
      const emailQ = query(scoped(EMPLOYEES_COLLECTION), where('email', '==', lowerId));
      const emailSnap = await getDocs(emailQ);
      if (!emailSnap.empty) {
        return this.parseEmployeeDoc(emailSnap.docs[0]);
      }

      // 5. Query-scan fallback for any field case-insensitively
      const allSnap = await getDocs(scoped(EMPLOYEES_COLLECTION));
      for (const d of allSnap.docs) {
        const user = this.parseEmployeeDoc(d);
        if (
          user.empId.toLowerCase() === lowerId ||
          user.loginId.toLowerCase() === lowerId ||
          user.id.toLowerCase() === lowerId ||
          user.email.toLowerCase() === lowerId
        ) {
          return user;
        }
      }
    } catch (err) {
      console.warn('[Firestore] Error finding employee in live database:', err);
    }
    return null;
  },

  async saveEmployee(employee: User): Promise<void> {
    await setDoc(doc(db, EMPLOYEES_COLLECTION, employee.id), cleanFirestoreData(employee));
  },

  async updateEmployee(employeeId: string, updates: Partial<User>): Promise<void> {
    await updateDoc(doc(db, EMPLOYEES_COLLECTION, employeeId), cleanFirestoreData(updates));
  },

  async deleteEmployee(employeeId: string): Promise<void> {
    await deleteDoc(doc(db, EMPLOYEES_COLLECTION, employeeId));
  },

  // Document Masters
  async getDocuments(): Promise<DocumentMaster[]> {
    try {
      const snap = await getDocs(scoped(DOCS_COLLECTION));
      const docs = snap.docs.map((d) => d.data() as DocumentMaster);
      return docs.sort((a, b) => {
        const aTime = Math.max(new Date(a.updatedAt || 0).getTime(), new Date(a.createdAt || 0).getTime());
        const bTime = Math.max(new Date(b.updatedAt || 0).getTime(), new Date(b.createdAt || 0).getTime());
        return bTime - aTime;
      });
    } catch (e) {
      console.warn('[Firestore] Error getting documents (using local cache):', e);
      return [];
    }
  },

  async saveDocument(docMaster: DocumentMaster): Promise<void> {
    try {
      await setDoc(doc(db, DOCS_COLLECTION, docMaster.id), cleanFirestoreData(docMaster));
    } catch (e) {
      console.warn('[Firestore] Save document offline note:', e);
    }
  },

  // Versions
  async getVersions(): Promise<DocumentVersion[]> {
    try {
      const snap = await getDocs(scoped(VERSIONS_COLLECTION));
      const vers = snap.docs.map((d) => d.data() as DocumentVersion);
      return vers.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    } catch (e) {
      console.warn('[Firestore] Error getting versions (using local cache):', e);
      return [];
    }
  },

  async saveVersion(version: DocumentVersion): Promise<void> {
    try {
      // Ensure large media payloads (e.g. video base64) are stored in server/IndexedDB storage rather than crashing Firestore with >1MB payload
      const sanitizedVersion = { ...version };
      if (sanitizedVersion.fileUrl && sanitizedVersion.fileUrl.startsWith('data:')) {
        try {
          sanitizedVersion.fileUrl = await ensurePersistentMedia(
            sanitizedVersion.fileUrl,
            sanitizedVersion.fileName,
            sanitizedVersion.mimeType,
            sanitizedVersion.documentId,
            sanitizedVersion.id
          );
        } catch (e) {
          console.warn('[Firestore] Media upload fallback for saveVersion:', e);
        }
      }
      if (sanitizedVersion.originalFileUrl && sanitizedVersion.originalFileUrl.startsWith('data:')) {
        sanitizedVersion.originalFileUrl = sanitizedVersion.fileUrl;
      }
      await setDoc(doc(db, VERSIONS_COLLECTION, sanitizedVersion.id), cleanFirestoreData(sanitizedVersion));
    } catch (e) {
      console.warn('[Firestore] Save version offline note:', e);
    }
  },

  async updateVersion(versionId: string, updates: Partial<DocumentVersion>): Promise<void> {
    try {
      const sanitizedUpdates = { ...updates };
      if (sanitizedUpdates.fileUrl && sanitizedUpdates.fileUrl.startsWith('data:')) {
        try {
          sanitizedUpdates.fileUrl = await ensurePersistentMedia(
            sanitizedUpdates.fileUrl,
            sanitizedUpdates.fileName || 'media_asset',
            sanitizedUpdates.mimeType || 'video/mp4',
            sanitizedUpdates.documentId,
            versionId
          );
        } catch (e) {
          console.warn('[Firestore] Media upload fallback for updateVersion:', e);
        }
      }
      if (sanitizedUpdates.originalFileUrl && sanitizedUpdates.originalFileUrl.startsWith('data:')) {
        sanitizedUpdates.originalFileUrl = sanitizedUpdates.fileUrl;
      }
      await updateDoc(doc(db, VERSIONS_COLLECTION, versionId), cleanFirestoreData(sanitizedUpdates));
    } catch (e) {
      console.warn('[Firestore] Update version offline note:', e);
    }
  },

  // Audit Logs
  async getAuditLogs(): Promise<AuditLogEntry[]> {
    try {
      const snap = await getDocs(scoped(AUDIT_COLLECTION));
      return snap.docs.map((d) => d.data() as AuditLogEntry);
    } catch (e) {
      console.warn('[Firestore] Error getting audit logs (using local cache):', e);
      return [];
    }
  },

  async saveAuditLog(log: AuditLogEntry): Promise<void> {
    try {
      await setDoc(doc(db, AUDIT_COLLECTION, log.id), cleanFirestoreData(log));
    } catch (e) {
      console.warn('[Firestore] Save audit log offline note:', e);
    }
  },

  // Acknowledgments
  async getAcknowledgements(): Promise<AcknowledgementRecord[]> {
    try {
      const snap = await getDocs(scoped(ACKS_COLLECTION));
      const items = snap.docs.map((d) => ({ ...d.data(), id: d.id }) as AcknowledgementRecord);
      // Deduplicate in case multiple records exist for (docId, ver, empId)
      const canonicalMap = new Map<string, AcknowledgementRecord>();
      for (const item of items) {
        if (!item.documentId) continue;
        const emp = (item.employeeId || item.employeeEmail || '').toLowerCase().trim();
        const ver = (item.versionNumber || '1.0').trim();
        const key = `${item.documentId.toLowerCase()}_${ver}_${emp}`;
        const existing = canonicalMap.get(key);
        if (!existing || (item.status === 'ACKNOWLEDGED' && existing.status !== 'ACKNOWLEDGED')) {
          canonicalMap.set(key, item);
        }
      }
      return Array.from(canonicalMap.values());
    } catch (e) {
      console.warn('[Firestore] Error getting acknowledgements (using local cache):', e);
      return [];
    }
  },

  async saveAcknowledgement(ack: AcknowledgementRecord): Promise<void> {
    try {
      const cleanEmpId = (ack.employeeId || ack.employeeEmail || 'unknown').toLowerCase().replace(/[^a-z0-9_-]/g, '_');
      const cleanDocId = (ack.documentId || '').toLowerCase().replace(/[^a-z0-9_-]/g, '_');
      const cleanVer = (ack.versionNumber || '1.0').replace(/\./g, '_');
      const deterministicId = `ack_${cleanDocId}_v${cleanVer}_${cleanEmpId}`;
      const docRef = doc(db, ACKS_COLLECTION, deterministicId);

      // If writing a PENDING record, verify that an existing ACKNOWLEDGED record is never downgraded
      if (ack.status === 'PENDING') {
        const existingSnap = await getDoc(docRef);
        if (existingSnap.exists()) {
          const existingData = existingSnap.data();
          if (existingData?.status === 'ACKNOWLEDGED') {
            return;
          }
        }
      }

      const record: AcknowledgementRecord = {
        ...ack,
        id: deterministicId,
        offlineSignOff: ack.offlineSignOff ?? (ack.signOffType === 'OFFLINE' || (ack.signatureReference?.startsWith('MANUAL-ATTEST') ?? false)),
      };
      await setDoc(docRef, cleanFirestoreData(record), { merge: true });
    } catch (e) {
      console.warn('[Firestore] Save acknowledgement offline note:', e);
    }
  },

  // Document Suggestions
  async getSuggestions(): Promise<DocumentSuggestion[]> {
    try {
      const snap = await getDocs(scoped(SUGGESTIONS_COLLECTION));
      const suggestions = snap.docs.map((d) => ({ ...d.data(), id: d.id }) as DocumentSuggestion);
      return suggestions.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    } catch (e) {
      console.warn('[Firestore] Error getting suggestions (using local cache):', e);
      return [];
    }
  },

  async saveSuggestion(suggestion: DocumentSuggestion): Promise<void> {
    try {
      await setDoc(doc(db, SUGGESTIONS_COLLECTION, suggestion.id), cleanFirestoreData(suggestion));
    } catch (e) {
      console.warn('[Firestore] Save suggestion offline note:', e);
    }
  },

  async updateSuggestion(suggestionId: string, updates: Partial<DocumentSuggestion>): Promise<void> {
    try {
      await updateDoc(doc(db, SUGGESTIONS_COLLECTION, suggestionId), cleanFirestoreData(updates));
    } catch (e) {
      console.warn('[Firestore] Update suggestion offline note:', e);
    }
  },

  // Delete a single document master and its associated versions & acknowledgements
  async deleteDocument(documentId: string): Promise<void> {
    try {
      const targetLower = documentId.toLowerCase().trim();

      // 1. Delete document master (by ID or matching documentId)
      const dSnap = await getDocs(scoped(DOCS_COLLECTION));
      let logicalDocId = documentId;
      for (const d of dSnap.docs) {
        const data = d.data() as any;
        const dIdLower = (d.id || '').toLowerCase().trim();
        const dataIdLower = (data.id || '').toLowerCase().trim();
        const dataDocIdLower = (data.documentId || '').toLowerCase().trim();

        if (
          dIdLower === targetLower ||
          dataIdLower === targetLower ||
          dataDocIdLower === targetLower
        ) {
          if (data.documentId) logicalDocId = data.documentId;
          await deleteDoc(doc(db, DOCS_COLLECTION, d.id));
        }
      }

      const logicalLower = logicalDocId.toLowerCase().trim();

      // 2. Delete all matching versions
      const vSnap = await getDocs(scoped(VERSIONS_COLLECTION));
      for (const d of vSnap.docs) {
        const data = d.data() as DocumentVersion;
        const vDocIdLower = (data.documentId || '').toLowerCase().trim();
        const vMasterIdLower = (data.documentMasterId || '').toLowerCase().trim();
        const dIdLower = (d.id || '').toLowerCase().trim();

        if (
          dIdLower === targetLower ||
          dIdLower === logicalLower ||
          vMasterIdLower === targetLower ||
          vMasterIdLower === logicalLower ||
          vDocIdLower === targetLower ||
          vDocIdLower === logicalLower
        ) {
          await deleteDoc(doc(db, VERSIONS_COLLECTION, d.id));
        }
      }

      // 3. Delete all matching acknowledgments
      const aSnap = await getDocs(scoped(ACKS_COLLECTION));
      for (const d of aSnap.docs) {
        const data = d.data() as AcknowledgementRecord;
        const aDocIdLower = (data.documentId || '').toLowerCase().trim();
        if (aDocIdLower === targetLower || aDocIdLower === logicalLower) {
          await deleteDoc(doc(db, ACKS_COLLECTION, d.id));
        }
      }

      // 4. Delete all matching employee suggestions from documentSuggestions
      const sSnap = await getDocs(scoped(SUGGESTIONS_COLLECTION));
      for (const d of sSnap.docs) {
        const data = d.data() as DocumentSuggestion;
        const sDocId = (data.documentId || '').toLowerCase().trim();
        const sMasterId = (data.documentMasterId || '').toLowerCase().trim();
        const dIdLower = (d.id || '').toLowerCase().trim();

        if (
          dIdLower === targetLower ||
          dIdLower === logicalLower ||
          sMasterId === targetLower ||
          sMasterId === logicalLower ||
          sDocId === targetLower ||
          sDocId === logicalLower
        ) {
          await deleteDoc(doc(db, SUGGESTIONS_COLLECTION, d.id));
        }
      }
    } catch (err) {
      console.error('[Firestore] Error deleting document:', err);
      throw err;
    }
  },

  // Clear all documents, versions, acknowledgments, and suggestions from Firestore database
  async clearAllDocuments(): Promise<void> {
    try {
      console.log('[Firestore] Clearing all documents, versions, acknowledgements, and suggestions...');
      const dSnap = await getDocs(scoped(DOCS_COLLECTION));
      for (const d of dSnap.docs) {
        await deleteDoc(doc(db, DOCS_COLLECTION, d.id));
      }

      const vSnap = await getDocs(scoped(VERSIONS_COLLECTION));
      for (const d of vSnap.docs) {
        await deleteDoc(doc(db, VERSIONS_COLLECTION, d.id));
      }

      const aSnap = await getDocs(scoped(ACKS_COLLECTION));
      for (const d of aSnap.docs) {
        await deleteDoc(doc(db, ACKS_COLLECTION, d.id));
      }

      const sSnap = await getDocs(scoped(SUGGESTIONS_COLLECTION));
      for (const d of sSnap.docs) {
        await deleteDoc(doc(db, SUGGESTIONS_COLLECTION, d.id));
      }
      console.log('[Firestore] All document collections and suggestions cleared successfully.');
    } catch (err) {
      console.error('[Firestore] Error clearing document collections:', err);
      throw err;
    }
  },

  // Real-time listener for employees and users
  subscribeToEmployees(callback: (employees: User[]) => void) {
    return onSnapshot(
      scoped(EMPLOYEES_COLLECTION),
      (snap) => {
        const items = snap.docs.map((d) => {
          const data = d.data() as any;
          const docId = data.id || d.id;
          const rawRole = (data.role || '').toString().toUpperCase().trim();
          const rawLoginId = (data.loginId || data.empId || docId || '').toString().toUpperCase().trim();
          const rawTitle = (data.title || data.designation || '').toString().toUpperCase();
          const rawDept = (data.departmentName || data.department || data.departmentId || '').toString().toUpperCase();
          const lowerDocId = docId.toLowerCase();

          let role = UserRole.EMPLOYEE;
          if (
            rawRole === 'CREATOR' ||
            rawRole === 'HR' ||
            rawRole === 'AUTHOR' ||
            rawRole.includes('CREATOR') ||
            rawRole.includes('HR') ||
            lowerDocId.includes('creator') ||
            lowerDocId.includes('hr') ||
            rawLoginId.startsWith('HR') ||
            rawLoginId === 'CREATOR' ||
            rawDept.includes('HUMAN RESOURCES') ||
            rawDept === 'HR' ||
            rawTitle.includes('HR') ||
            rawTitle.includes('CREATOR')
          ) {
            role = UserRole.CREATOR;
          } else if (
            rawRole === 'REVIEWER' ||
            rawRole === 'APPROVER' ||
            rawRole.includes('REVIEWER') ||
            rawRole.includes('APPROVER') ||
            lowerDocId.includes('reviewer') ||
            lowerDocId.includes('approver') ||
            lowerDocId.includes('app') ||
            rawLoginId.startsWith('AMA') ||
            rawLoginId.startsWith('APP') ||
            rawLoginId.startsWith('REV') ||
            rawLoginId === 'APPROVER' ||
            rawLoginId === 'REVIEWER' ||
            rawTitle.includes('APPROVER') ||
            rawTitle.includes('REVIEWER')
          ) {
            role = UserRole.REVIEWER;
          }

          const empId = data.empId || data.employeeId || data.loginId || docId;
          const loginId = data.loginId || data.empId || data.employeeId || docId;
          const name =
            data.name ||
            data.fullName ||
            data.employeeName ||
            (role === UserRole.CREATOR ? 'HR Creator' : role === UserRole.REVIEWER ? 'Approver' : 'Employee');
          const email =
            data.email ||
            (empId ? `${empId.toLowerCase()}@amaavigo.com` : 'employee@amaavigo.com');

          return {
            id: docId,
            empId,
            loginId,
            name,
            email,
            role,
            title:
              data.title ||
              data.designation ||
              (role === UserRole.CREATOR
                ? 'HR Policy & Governance Lead'
                : role === UserRole.REVIEWER
                ? 'VP of Human Resources & Governance'
                : 'Staff Member'),
            departmentName:
              data.departmentName ||
              data.department ||
              (role === UserRole.CREATOR || role === UserRole.REVIEWER
                ? 'Human Resources'
                : 'Operations'),
            companyName: data.companyName || '',
            active: data.active !== false && data.status !== 'INACTIVE',
            avatar: data.avatar || data.avatarUrl,
            ...data,
          } as User;
        });
        callback(items);
      },
      (error) => {
        console.warn('[Firestore] Employees subscription offline/retry note:', error?.message || error);
      }
    );
  },

  // Real-time listener for document changes
  subscribeToDocuments(callback: (docs: DocumentMaster[]) => void) {
    return onSnapshot(
      scoped(DOCS_COLLECTION),
      (snap) => {
        const items = snap.docs.map((d) => d.data() as DocumentMaster);
        callback(items);
      },
      (error) => {
        console.warn('[Firestore] Documents subscription offline/retry note:', error?.message || error);
      }
    );
  },

  // Real-time listener for versions
  subscribeToVersions(callback: (versions: DocumentVersion[]) => void) {
    return onSnapshot(
      scoped(VERSIONS_COLLECTION),
      (snap) => {
        const items = snap.docs.map((d) => d.data() as DocumentVersion);
        callback(items);
      },
      (error) => {
        console.warn('[Firestore] Versions subscription offline/retry note:', error?.message || error);
      }
    );
  },

  // Real-time listener for acknowledgments
  subscribeToAcknowledgements(callback: (acks: AcknowledgementRecord[]) => void) {
    return onSnapshot(
      scoped(ACKS_COLLECTION),
      (snap) => {
        const items = snap.docs.map((d) => ({ ...d.data(), id: d.id }) as AcknowledgementRecord);
        const canonicalMap = new Map<string, AcknowledgementRecord>();
        for (const item of items) {
          if (!item.documentId) continue;
          const emp = (item.employeeId || item.employeeEmail || '').toLowerCase().trim();
          const ver = (item.versionNumber || '1.0').trim();
          const key = `${item.documentId.toLowerCase()}_${ver}_${emp}`;
          const existing = canonicalMap.get(key);
          if (!existing || (item.status === 'ACKNOWLEDGED' && existing.status !== 'ACKNOWLEDGED')) {
            canonicalMap.set(key, item);
          }
        }
        callback(Array.from(canonicalMap.values()));
      },
      (error) => {
        console.warn('[Firestore] Acknowledgements subscription offline/retry note:', error?.message || error);
      }
    );
  },

  // Real-time listener for audit logs
  subscribeToAuditLogs(callback: (logs: AuditLogEntry[]) => void) {
    return onSnapshot(
      scoped(AUDIT_COLLECTION),
      (snap) => {
        const items = snap.docs.map((d) => d.data() as AuditLogEntry);
        callback(items);
      },
      (error) => {
        console.warn('[Firestore] Audit logs subscription offline/retry note:', error?.message || error);
      }
    );
  },

  // Real-time listener for document suggestions
  subscribeToSuggestions(callback: (suggestions: DocumentSuggestion[]) => void) {
    return onSnapshot(
      scoped(SUGGESTIONS_COLLECTION),
      (snap) => {
        const items = snap.docs.map((d) => ({ ...d.data(), id: d.id }) as DocumentSuggestion);
        items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        callback(items);
      },
      (error) => {
        console.warn('[Firestore] Suggestions subscription offline/retry note:', error?.message || error);
      }
    );
  },
};
