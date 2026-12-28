// Firebase Web SDK (v11) + Cloud Firestore Real-time Sync cho dự án vatli-thpt-tqt
import { initializeApp } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js";
import { getAnalytics, isSupported as isAnalyticsSupported } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-analytics.js";
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  deleteDoc,
  onSnapshot,
  query,
  orderBy,
  limit,
  writeBatch,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js";

// Cấu hình Firebase Web App của dự án vatli-thpt-tqt
export const firebaseConfig = {
  apiKey: "AIzaSyBBKtXY5d5NXU3zu9QCXU0DyJbq9bPmWAI",
  authDomain: "vatli-thpt-tqt.firebaseapp.com",
  projectId: "vatli-thpt-tqt",
  storageBucket: "vatli-thpt-tqt.firebasestorage.app",
  messagingSenderId: "895778007802",
  appId: "1:895778007802:web:6300819177df4ec5d37743",
  measurementId: "G-E8W2GV8RNY"
};

const COLLECTIONS = {
  META: "tqt_app_meta",
  CURRICULUM: "tqt_curriculum",
  EXAM_BANK: "tqt_exam_bank",
  SCORES: "tqt_scores",
  EXAM_RESULTS: "tqt_exam_results",
  ACTIVITY_LOGS: "tqt_activity_logs",
  TEACHER_SETTINGS: "teacher_settings"
};

// Loại bỏ giá trị undefined (Firestore không chấp nhận undefined)
function sanitizeForFirestore(val) {
  if (val === undefined) return null;
  if (val === null || typeof val !== "object") return val;
  if (Array.isArray(val)) return val.map((item) => sanitizeForFirestore(item));
  const out = {};
  for (const [k, v] of Object.entries(val)) {
    if (v !== undefined) {
      out[k] = sanitizeForFirestore(v);
    }
  }
  return out;
}

function safeDocId(rawId, prefix = "doc") {
  const cleaned = String(rawId || `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`)
    .replace(/[\/#?[\]*]/g, "_")
    .trim();
  return cleaned || `${prefix}_${Date.now()}`;
}

function estimateBytes(obj) {
  try {
    return new Blob([JSON.stringify(obj)]).size;
  } catch {
    return 0;
  }
}

const app = initializeApp(firebaseConfig);
let analytics = null;
isAnalyticsSupported()
  .then((supported) => {
    if (supported) {
      analytics = getAnalytics(app);
    }
  })
  .catch(() => {});

const db = getFirestore(app);

let isConnected = false;
let lastStatus = {
  mode: "local",
  projectId: firebaseConfig.projectId,
  label: "Đang kết nối Firebase (vatli-thpt-tqt)...",
  errorCode: null
};
const unsubscribers = [];

function notifyStatus(cb, mode, label, errorCode = null) {
  lastStatus = {
    mode,
    projectId: firebaseConfig.projectId,
    label,
    errorCode
  };
  try {
    cb?.(lastStatus);
  } catch {}
}

async function seedInitialCloudData(initial) {
  const students = Array.isArray(initial.students) ? initial.students : [];
  await setDoc(doc(db, COLLECTIONS.META, "students"), {
    items: sanitizeForFirestore(students),
    updatedAt: Date.now()
  });

  const curriculum = Array.isArray(initial.curriculum) ? initial.curriculum : [];
  for (const lesson of curriculum) {
    if (!lesson || !lesson.id) continue;
    const payload = sanitizeForFirestore(lesson);
    if (estimateBytes(payload) <= 950000) {
      await setDoc(doc(db, COLLECTIONS.CURRICULUM, safeDocId(lesson.id, "les")), payload);
    }
  }

  const examBank = Array.isArray(initial.examBank) ? initial.examBank : [];
  for (const exam of examBank) {
    if (!exam || !exam.id) continue;
    const payload = sanitizeForFirestore(exam);
    if (estimateBytes(payload) <= 950000) {
      await setDoc(doc(db, COLLECTIONS.EXAM_BANK, safeDocId(exam.id, "ex")), payload);
    }
  }

  const logs = Array.isArray(initial.activityLogs) ? initial.activityLogs.slice(0, 20) : [];
  for (const entry of logs) {
    if (!entry || !entry.id) continue;
    await setDoc(doc(db, COLLECTIONS.ACTIVITY_LOGS, safeDocId(entry.id, "log")), sanitizeForFirestore(entry));
  }
}

function attachRealtimeListeners(onRemoteUpdate, onStatusChange) {
  while (unsubscribers.length) {
    const unsub = unsubscribers.pop();
    try { unsub(); } catch {}
  }

  const handleListenerError = (err) => {
    const code = err?.code || "unavailable";
    if (code === "permission-denied" || code === "not-found" || code === "failed-precondition") {
      isConnected = false;
      notifyStatus(
        onStatusChange,
        "local",
        "Lưu cục bộ (cần bật Firestore / Rules trên vatli-thpt-tqt)",
        code
      );
    }
  };

  // 1. Danh sách học sinh (đồng bộ trực tiếp với Cổng Học sinh & Phân hệ 1)
  unsubscribers.push(
    onSnapshot(
      doc(db, COLLECTIONS.META, "students"),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data();
          if (Array.isArray(data?.items)) {
            onRemoteUpdate("students", data.items);
          }
        }
      },
      handleListenerError
    )
  );

  // 2. Danh sách bài học (Phân hệ 2 + Học sinh)
  unsubscribers.push(
    onSnapshot(
      collection(db, COLLECTIONS.CURRICULUM),
      (snap) => {
        if (!snap.empty) {
          const items = snap.docs
            .map((d) => d.data())
            .sort((a, b) => Number(b.createdAt || b.updatedAt || 0) - Number(a.createdAt || a.updatedAt || 0));
          onRemoteUpdate("curriculum", items);
        }
      },
      handleListenerError
    )
  );

  // 3. Kho đề thi (Phân hệ 3 + Học sinh)
  unsubscribers.push(
    onSnapshot(
      collection(db, COLLECTIONS.EXAM_BANK),
      (snap) => {
        if (!snap.empty) {
          const items = snap.docs
            .map((d) => d.data())
            .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0));
          onRemoteUpdate("exam_bank", items);
        }
      },
      handleListenerError
    )
  );

  // 4. Điểm ôn tập theo bài
  unsubscribers.push(
    onSnapshot(
      collection(db, COLLECTIONS.SCORES),
      (snap) => {
        const items = snap.docs
          .map((d) => d.data())
          .sort((a, b) => Number(b.timestamp || 0) - Number(a.timestamp || 0));
        onRemoteUpdate("scores", items);
      },
      handleListenerError
    )
  );

  // 5. Điểm Kho đề thi
  unsubscribers.push(
    onSnapshot(
      collection(db, COLLECTIONS.EXAM_RESULTS),
      (snap) => {
        const items = snap.docs
          .map((d) => d.data())
          .sort((a, b) => Number(b.timestamp || 0) - Number(a.timestamp || 0));
        onRemoteUpdate("exam_results", items);
      },
      handleListenerError
    )
  );

  // 6. Nhật ký hoạt động trực tiếp (Phân hệ 4 Real-time)
  unsubscribers.push(
    onSnapshot(
      query(collection(db, COLLECTIONS.ACTIVITY_LOGS), orderBy("timestamp", "desc"), limit(120)),
      (snap) => {
        const items = snap.docs.map((d) => d.data());
        if (items.length > 0) {
          onRemoteUpdate("activity", items);
        }
      },
      handleListenerError
    )
  );

  // 7. Phiên giám sát phòng thi trực tiếp (Chống gian lận 8 cấp — lưu trong tqt_app_meta để tương thích 100% Rules hiện tại)
  unsubscribers.push(
    onSnapshot(
      collection(db, COLLECTIONS.META),
      (snap) => {
        const sessions = [];
        snap.docs.forEach((d) => {
          if (d.id.startsWith("proc_")) {
            const raw = d.data() || {};
            const startedAtServerMs = raw.startedAtServer?.toMillis ? raw.startedAtServer.toMillis() : (raw.startedAtClient || 0);
            const lastHeartbeatServerMs = raw.lastHeartbeatServer?.toMillis ? raw.lastHeartbeatServer.toMillis() : (raw.lastHeartbeatClient || 0);
            sessions.push({ ...raw, startedAtServerMs, lastHeartbeatServerMs });
          }
        });
        sessions.sort((a, b) => Number(b.lastHeartbeatServerMs || b.startedAtServerMs || 0) - Number(a.lastHeartbeatServerMs || a.startedAtServerMs || 0));
        onRemoteUpdate("active_sessions", sessions);
      },
      handleListenerError
    )
  );
}

async function clearCollectionDocs(colName) {
  const snap = await getDocs(collection(db, colName));
  if (snap.empty) return;
  let batch = writeBatch(db);
  let count = 0;
  for (const d of snap.docs) {
    batch.delete(d.ref);
    count++;
    if (count >= 400) {
      await batch.commit();
      batch = writeBatch(db);
      count = 0;
    }
  }
  if (count > 0) await batch.commit();
}

const FirebaseSync = {
  app,
  db,
  getAnalyticsInstance: () => analytics,
  config: firebaseConfig,
  isConnected: () => isConnected,
  getStatus: () => ({ ...lastStatus }),

  async connect({ getInitialState, onRemoteUpdate, onStatusChange }) {
    notifyStatus(onStatusChange, "connecting", "Đang kết nối Firebase (vatli-thpt-tqt)...");
    try {
      const studentsRef = doc(db, COLLECTIONS.META, "students");
      const probe = await Promise.race([
        getDoc(studentsRef),
        new Promise((_, reject) => setTimeout(() => reject(Object.assign(new Error("timeout"), { code: "deadline-exceeded" })), 6500))
      ]);

      if (!probe.exists()) {
        const initial = typeof getInitialState === "function" ? getInitialState() : {};
        await seedInitialCloudData(initial);
      }

      isConnected = true;
      notifyStatus(onStatusChange, "firebase", "Firebase Firestore (vatli-thpt-tqt)");
      attachRealtimeListeners(onRemoteUpdate, onStatusChange);
      return true;
    } catch (err) {
      isConnected = false;
      const code = err?.code || "unavailable";
      const label =
        code === "permission-denied"
          ? "Lưu cục bộ (cần mở Firestore Rules trên vatli-thpt-tqt)"
          : code === "not-found" || code === "failed-precondition"
          ? "Lưu cục bộ (chưa tạo Firestore Database trên vatli-thpt-tqt)"
          : "Lưu cục bộ (Firebase đang ngoại tuyến)";
      notifyStatus(onStatusChange, "local", label, code);
      return false;
    }
  },

  async saveStudents(students) {
    if (!isConnected) return false;
    await setDoc(doc(db, COLLECTIONS.META, "students"), {
      items: sanitizeForFirestore(students || []),
      updatedAt: Date.now()
    });
    return true;
  },

  async upsertLesson(lessonObj) {
    if (!isConnected || !lessonObj?.id) return false;
    const payload = sanitizeForFirestore(lessonObj);
    if (estimateBytes(payload) > 950000) {
      throw new Error("Dung lượng bài học (kèm ảnh Base64) vượt quá giới hạn 1MB của một tài liệu Firestore.");
    }
    await setDoc(doc(db, COLLECTIONS.CURRICULUM, safeDocId(lessonObj.id, "les")), payload);
    return true;
  },

  async deleteLesson(lessonId) {
    if (!isConnected || !lessonId) return false;
    await deleteDoc(doc(db, COLLECTIONS.CURRICULUM, safeDocId(lessonId, "les")));
    return true;
  },

  async saveCurriculum(curriculum) {
    if (!isConnected || !Array.isArray(curriculum)) return false;
    for (const lesson of curriculum) {
      if (lesson?.id) await this.upsertLesson(lesson);
    }
    return true;
  },

  async upsertExam(examObj) {
    if (!isConnected || !examObj?.id) return false;
    const payload = sanitizeForFirestore(examObj);
    if (estimateBytes(payload) > 950000) {
      throw new Error("Dung lượng đề thi (kèm ảnh Base64) vượt quá giới hạn 1MB của Firestore. Vui lòng nén bớt ảnh.");
    }
    await setDoc(doc(db, COLLECTIONS.EXAM_BANK, safeDocId(examObj.id, "ex")), payload);
    return true;
  },

  async deleteExam(examId) {
    if (!isConnected || !examId) return false;
    await deleteDoc(doc(db, COLLECTIONS.EXAM_BANK, safeDocId(examId, "ex")));
    return true;
  },

  async saveExamBank(examBank) {
    if (!isConnected || !Array.isArray(examBank)) return false;
    for (const exam of examBank) {
      if (exam?.id) await this.upsertExam(exam);
    }
    return true;
  },

  async addScore(scoreRecord) {
    if (!isConnected || !scoreRecord?.id) return false;
    await setDoc(doc(db, COLLECTIONS.SCORES, safeDocId(scoreRecord.id, "sc")), sanitizeForFirestore(scoreRecord));
    return true;
  },

  async deleteScore(scoreId) {
    if (!isConnected || !scoreId) return false;
    await deleteDoc(doc(db, COLLECTIONS.SCORES, safeDocId(scoreId, "sc")));
    return true;
  },

  async addExamResult(resultRecord) {
    if (!isConnected || !resultRecord?.id) return false;
    await setDoc(doc(db, COLLECTIONS.EXAM_RESULTS, safeDocId(resultRecord.id, "res")), sanitizeForFirestore(resultRecord));
    return true;
  },

  async updateExamResult(resultRecord) {
    if (!isConnected || !resultRecord?.id) return false;
    await setDoc(doc(db, COLLECTIONS.EXAM_RESULTS, safeDocId(resultRecord.id, "res")), sanitizeForFirestore(resultRecord), { merge: true });
    return true;
  },

  async deleteExamResult(resultId) {
    if (!isConnected || !resultId) return false;
    await deleteDoc(doc(db, COLLECTIONS.EXAM_RESULTS, safeDocId(resultId, "res")));
    return true;
  },

  async clearAllScores() {
    if (!isConnected) return false;
    await clearCollectionDocs(COLLECTIONS.SCORES);
    await clearCollectionDocs(COLLECTIONS.EXAM_RESULTS);
    return true;
  },

  async addActivityLog(entry) {
    if (!isConnected || !entry?.id) return false;
    await setDoc(doc(db, COLLECTIONS.ACTIVITY_LOGS, safeDocId(entry.id, "log")), sanitizeForFirestore(entry));
    return true;
  },

  async clearActivityLogs() {
    if (!isConnected) return false;
    await clearCollectionDocs(COLLECTIONS.ACTIVITY_LOGS);
    return true;
  },

  // --- Cấp 6 & 8: Đồng bộ phiên thi trực tiếp (serverTimestamp, 1 thiết bị duy nhất, đình chỉ từ xa) ---
  async getExamSession(sessionKey) {
    if (!isConnected || !sessionKey) return null;
    const ref = doc(db, COLLECTIONS.META, `proc_${safeDocId(sessionKey, "s")}`);
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    const raw = snap.data() || {};
    return {
      ...raw,
      startedAtServerMs: raw.startedAtServer?.toMillis ? raw.startedAtServer.toMillis() : (raw.startedAtClient || 0),
      lastHeartbeatServerMs: raw.lastHeartbeatServer?.toMillis ? raw.lastHeartbeatServer.toMillis() : (raw.lastHeartbeatClient || 0)
    };
  },

  async upsertExamSession(sessionObj, isInitial = false) {
    if (!isConnected || !sessionObj?.sessionKey) return false;
    const ref = doc(db, COLLECTIONS.META, `proc_${safeDocId(sessionObj.sessionKey, "s")}`);
    const clean = sanitizeForFirestore(sessionObj);
    if (estimateBytes(clean) > 900000 && Array.isArray(clean.violationLogs)) {
      clean.violationLogs = clean.violationLogs.map((v, i) => (i < 2 ? v : { ...v, evidenceImage: "" }));
    }
    const payload = {
      ...clean,
      docType: "exam_session",
      lastHeartbeatServer: serverTimestamp()
    };
    if (isInitial) {
      payload.startedAtServer = serverTimestamp();
      payload.remoteCommand = null;
    }
    await setDoc(ref, payload, { merge: true });
    return true;
  },

  watchExamSession(sessionKey, callback) {
    if (!isConnected || !sessionKey) return () => {};
    const ref = doc(db, COLLECTIONS.META, `proc_${safeDocId(sessionKey, "s")}`);
    return onSnapshot(
      ref,
      (snap) => {
        if (!snap.exists()) return;
        const raw = snap.data() || {};
        callback({
          ...raw,
          startedAtServerMs: raw.startedAtServer?.toMillis ? raw.startedAtServer.toMillis() : (raw.startedAtClient || 0),
          lastHeartbeatServerMs: raw.lastHeartbeatServer?.toMillis ? raw.lastHeartbeatServer.toMillis() : (raw.lastHeartbeatClient || 0)
        });
      },
      () => {}
    );
  },

  async suspendExamSession(sessionKey, patch = {}) {
    if (!isConnected || !sessionKey) return false;
    const ref = doc(db, COLLECTIONS.META, `proc_${safeDocId(sessionKey, "s")}`);
    await setDoc(
      ref,
      {
        ...sanitizeForFirestore(patch),
        docType: "exam_session",
        sessionKey,
        status: "suspended",
        remoteCommand: "FORCE_SUBMIT",
        suspendedAtServer: serverTimestamp(),
        lastHeartbeatServer: serverTimestamp()
      },
      { merge: true }
    );
    return true;
  },

  async clearExamSession(sessionKey) {
    if (!isConnected || !sessionKey) return false;
    await deleteDoc(doc(db, COLLECTIONS.META, `proc_${safeDocId(sessionKey, "s")}`));
    return true;
  },

  // --- Cài đặt chống gian lận mặc định riêng theo từng tài khoản Giáo viên (teacher_settings / UID) ---
  async getTeacherSettings(teacherUid) {
    if (!isConnected || !teacherUid) return null;
    const uid = safeDocId(teacherUid, "teacher");
    try {
      const directSnap = await getDoc(doc(db, COLLECTIONS.TEACHER_SETTINGS, uid));
      if (directSnap.exists()) {
        const d = directSnap.data() || {};
        if (d.antiCheatConfig) return d.antiCheatConfig;
      }
    } catch {
      // Nếu rules Firestore trên cloud chưa mở collection teacher_settings, tự chuyển sang bản lưu trong tqt_app_meta
    }
    try {
      const metaSnap = await getDoc(doc(db, COLLECTIONS.META, `teacher_settings_${uid}`));
      if (metaSnap.exists()) {
        const d = metaSnap.data() || {};
        if (d.antiCheatConfig) return d.antiCheatConfig;
      }
    } catch {}
    return null;
  },

  async saveTeacherSettings(teacherUid, antiCheatConfig) {
    if (!isConnected || !teacherUid || !antiCheatConfig) return false;
    const uid = safeDocId(teacherUid, "teacher");
    const payload = {
      docType: "teacher_settings",
      teacherUid: uid,
      antiCheatConfig: sanitizeForFirestore(antiCheatConfig),
      updatedAt: Date.now(),
      updatedAtServer: serverTimestamp()
    };
    let savedAny = false;
    try {
      await setDoc(doc(db, COLLECTIONS.TEACHER_SETTINGS, uid), payload, { merge: true });
      savedAny = true;
    } catch {
      // Fallback sang tqt_app_meta nếu rules chưa bật teacher_settings
    }
    try {
      await setDoc(doc(db, COLLECTIONS.META, `teacher_settings_${uid}`), payload, { merge: true });
      savedAny = true;
    } catch {}
    return savedAny;
  },

  async restoreAll({ curriculum, scores, students, examBank, examResults }) {
    if (!isConnected) return false;
    if (Array.isArray(students)) await this.saveStudents(students);
    if (Array.isArray(curriculum) && curriculum.length) {
      await clearCollectionDocs(COLLECTIONS.CURRICULUM);
      await this.saveCurriculum(curriculum);
    }
    if (Array.isArray(examBank) && examBank.length) {
      await clearCollectionDocs(COLLECTIONS.EXAM_BANK);
      await this.saveExamBank(examBank);
    }
    if (Array.isArray(scores)) {
      await clearCollectionDocs(COLLECTIONS.SCORES);
      for (const s of scores) await this.addScore(s);
    }
    if (Array.isArray(examResults)) {
      await clearCollectionDocs(COLLECTIONS.EXAM_RESULTS);
      for (const r of examResults) await this.addExamResult(r);
    }
    return true;
  }
};

window.FirebaseSync = FirebaseSync;
window.dispatchEvent(new CustomEvent("tqt-firebase-sync-ready", { detail: FirebaseSync }));
