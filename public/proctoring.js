/* ============================================================================
   HỆ THỐNG CHỐNG GIAN LẬN 8 CẤP — HYBRID AI PROCTORING (PC & MOBILE)
   Trường THPT Trần Quốc Tuấn - Phân hiệu Phú Thiện | Tổ Vật lí – Công nghệ CN
   - Cấp 1-7: Toàn màn hình, chống rời tab/ứng dụng/chia đôi màn hình (>3s),
     khóa chuột phải/bôi đen/phím tắt/chụp màn hình, trộn đề Fisher-Yates,
     đồng bộ giờ serverTimestamp & khóa 1 thiết bị duy nhất, tự động thu bài
     khi vượt quá 3 lần vi phạm.
   - Cấp 8: Camera AI thích ứng tự động:
     + Máy tính có Webcam: TF.js + COCO-SSD (quét 1,5s/lần — phát hiện điện
       thoại, sách, >1 người, rời vị trí >5s, chụp ảnh bằng chứng JPEG 0.5).
     + Máy tính không có Webcam (phòng tin học): Không chặn thi, gắn nhãn
       "Không có Camera" trên bảng giám sát giáo viên.
     + Điện thoại: Tắt COCO-SSD, dùng nhận diện khuôn mặt nhẹ (FaceDetector /
       BlazeFace, quét 3s/lần) chống thi hộ & rời vị trí >5s.
   ============================================================================ */
(function (global) {
  "use strict";

  const MAX_VIOLATIONS = 3; // Ngưỡng tối đa 3 lần; vượt quá (> 3) sẽ khóa & tự động nộp bài
  const AWAY_GRACE_MS = 3000; // Rời tab / app / chia đôi màn hình > 3 giây -> +1 vi phạm
  const FS_AUTO_RESTORE_SEC = 3; // Sau cảnh báo thoát toàn màn hình 3 giây tiếp theo không bật lại -> hệ thống tự động bật
  const ABSENCE_LIMIT_MS = 5000; // Rời khỏi camera > 5 giây -> +1 vi phạm
  const VIOLATION_COOLDOWN_MS = 4500; // Chống đếm trùng sự kiện liên tiếp
  const AI_ALERT_COOLDOWN_MS = 9000; // Giãn cách giữa 2 lần chụp bằng chứng AI
  const MAX_EVIDENCE_PHOTOS = 6; // Tối đa 6 ảnh JPEG 0.5 / phiên để luôn gọn nhẹ trên Firestore
  const LS_ACTIVE_SESSIONS_KEY = "vlcn_tqt_active_sessions_v1";
  const SS_DEVICE_ID_KEY = "vlcn_tqt_device_session_id";

  // 0. Bộ 3 mức độ giám sát mẫu (Preset) & chuẩn hóa cấu hình chống gian lận theo đề thi
  const ANTI_CHEAT_PRESETS = {
    level1: {
      preset: "level1",
      label: "Mức 1 – Luyện tập (Nhẹ)",
      shortLabel: "Mức 1 • Luyện tập",
      requireFullscreenAndTabLock: false,
      shuffleQuestionsAndOptions: true,
      enableAiCamera: false,
      saveEvidencePhotos: false,
      maxViolations: 5,
      exceedAction: "warn_only"
    },
    level2: {
      preset: "level2",
      label: "Mức 2 – Kiểm tra thường xuyên (Trung bình)",
      shortLabel: "Mức 2 • KT Thường xuyên",
      requireFullscreenAndTabLock: true,
      shuffleQuestionsAndOptions: true,
      enableAiCamera: false,
      saveEvidencePhotos: false,
      maxViolations: 3,
      exceedAction: "auto_submit"
    },
    level3: {
      preset: "level3",
      label: "Mức 3 – Thi học kỳ / Tập trung (Nghiêm ngặt)",
      shortLabel: "Mức 3 • Thi học kỳ (8 cấp + AI)",
      requireFullscreenAndTabLock: true,
      shuffleQuestionsAndOptions: true,
      enableAiCamera: true,
      saveEvidencePhotos: true,
      maxViolations: 3,
      exceedAction: "auto_submit"
    }
  };

  function detectAntiCheatPreset(cfg) {
    if (!cfg || typeof cfg !== "object") return "level2";
    const keys = [
      "requireFullscreenAndTabLock",
      "shuffleQuestionsAndOptions",
      "enableAiCamera",
      "saveEvidencePhotos",
      "maxViolations",
      "exceedAction"
    ];
    for (const pid of ["level1", "level2", "level3"]) {
      const p = ANTI_CHEAT_PRESETS[pid];
      if (keys.every((k) => cfg[k] === p[k])) return pid;
    }
    return "custom";
  }

  function normalizeAntiCheatConfig(raw) {
    // Mặc định Mức 2 (Kiểm tra thường xuyên) cho đề cũ hoặc giáo viên chưa lưu cấu hình riêng
    const base = ANTI_CHEAT_PRESETS.level2;
    if (!raw || typeof raw !== "object") {
      return {
        preset: base.preset,
        requireFullscreenAndTabLock: base.requireFullscreenAndTabLock,
        shuffleQuestionsAndOptions: base.shuffleQuestionsAndOptions,
        enableAiCamera: base.enableAiCamera,
        saveEvidencePhotos: base.saveEvidencePhotos,
        maxViolations: base.maxViolations,
        exceedAction: base.exceedAction
      };
    }
    const enableAiCamera = Boolean(raw.enableAiCamera);
    const saveEvidencePhotos = enableAiCamera && Boolean(raw.saveEvidencePhotos);
    const maxNum = Math.round(Number(raw.maxViolations));
    const maxViolations = Number.isFinite(maxNum) ? Math.min(10, Math.max(1, maxNum)) : base.maxViolations;
    const exceedAction = raw.exceedAction === "warn_only" ? "warn_only" : "auto_submit";
    const normalized = {
      requireFullscreenAndTabLock: typeof raw.requireFullscreenAndTabLock === "boolean"
        ? raw.requireFullscreenAndTabLock
        : base.requireFullscreenAndTabLock,
      shuffleQuestionsAndOptions: typeof raw.shuffleQuestionsAndOptions === "boolean"
        ? raw.shuffleQuestionsAndOptions
        : base.shuffleQuestionsAndOptions,
      enableAiCamera,
      saveEvidencePhotos,
      maxViolations,
      exceedAction
    };
    normalized.preset = detectAntiCheatPreset(normalized);
    return normalized;
  }

  function getPresetConfig(presetId) {
    const p = ANTI_CHEAT_PRESETS[presetId] || ANTI_CHEAT_PRESETS.level2;
    return normalizeAntiCheatConfig(p);
  }

  function describeAntiCheatConfig(raw) {
    const c = normalizeAntiCheatConfig(raw);
    const presetMeta = ANTI_CHEAT_PRESETS[c.preset];
    const presetName = presetMeta ? presetMeta.shortLabel : "⚙️ Tùy chỉnh riêng";
    const parts = [];
    if (c.requireFullscreenAndTabLock) parts.push("Toàn màn hình & Chặn tab");
    if (c.shuffleQuestionsAndOptions) parts.push("Trộn đề");
    if (c.enableAiCamera) parts.push(c.saveEvidencePhotos ? "Camera AI + Lưu ảnh" : "Camera AI");
    else parts.push("Tắt Camera AI");
    parts.push(`Tối đa ${c.maxViolations} VP`);
    parts.push(c.exceedAction === "warn_only" ? "Cảnh báo đỏ" : "Tự thu bài");
    return {
      presetName,
      fullLabel: presetMeta ? presetMeta.label : "Tùy chỉnh riêng (Custom)",
      summaryText: `${presetName} • ${parts.join(" • ")}`
    };
  }

  // 1. Thuật toán Fisher-Yates chuẩn để trộn câu hỏi & đáp án theo từng học sinh
  function shuffleArrayFisherYates(list) {
    const arr = Array.isArray(list) ? [...list] : [];
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  function createShuffleOrder(exam) {
    if (!exam) return null;
    const p1 = Array.isArray(exam.part1) ? exam.part1 : [];
    const p2 = Array.isArray(exam.part2) ? exam.part2 : [];
    const p3 = Array.isArray(exam.part3) ? exam.part3 : [];

    const p1Ids = shuffleArrayFisherYates(p1.map(q => q.id));
    const p1OptMaps = {};
    p1.forEach((q) => {
      const len = Array.isArray(q.options) ? q.options.length : 4;
      const indices = Array.from({ length: len }, (_, idx) => idx);
      p1OptMaps[q.id] = shuffleArrayFisherYates(indices);
    });
    const p2Ids = shuffleArrayFisherYates(p2.map(q => q.id));
    const p3Ids = shuffleArrayFisherYates(p3.map(q => q.id));
    return { p1Ids, p1OptMaps, p2Ids, p3Ids, createdAt: Date.now() };
  }

  function reorderByIds(items, ids) {
    if (!Array.isArray(items) || !items.length) return [];
    if (!Array.isArray(ids) || !ids.length) return items;
    const byId = new Map(items.map(it => [it.id, it]));
    const ordered = [];
    ids.forEach(id => {
      if (byId.has(id)) {
        ordered.push(byId.get(id));
        byId.delete(id);
      }
    });
    byId.forEach(rest => ordered.push(rest));
    return ordered;
  }

  // 2. Nhận diện thiết bị PC/Laptop vs Mobile/Tablet
  function detectDeviceProfile() {
    const ua = navigator.userAgent || "";
    const uaMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile|Tablet/i.test(ua);
    const hasTouch = (navigator.maxTouchPoints || 0) > 1;
    const smallViewport = Math.min(window.screen?.width || window.innerWidth, window.innerWidth || 1024) <= 900;
    const isMobile = uaMobile || (hasTouch && smallViewport);
    return {
      isMobile,
      deviceType: isMobile ? "Điện thoại" : "Máy tính",
      userAgentShort: isMobile ? "Mobile/Tablet" : "PC/Laptop"
    };
  }

  function getOrCreateDeviceSessionId() {
    try {
      let id = sessionStorage.getItem(SS_DEVICE_ID_KEY);
      if (!id) {
        id = "dev_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8);
        sessionStorage.setItem(SS_DEVICE_ID_KEY, id);
      }
      return id;
    } catch {
      return "dev_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8);
    }
  }

  // 3. Âm thanh cảnh báo tổng hợp bằng Web Audio API (không cần file mp3)
  function playWarningBeep(urgent = false) {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      const beeps = urgent ? [0, 0.22, 0.44] : [0, 0.24];
      beeps.forEach((offset) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = urgent ? "sawtooth" : "triangle";
        osc.frequency.setValueAtTime(urgent ? 920 : 780, now + offset);
        gain.gain.setValueAtTime(0.001, now + offset);
        gain.gain.exponentialRampToValueAtTime(0.22, now + offset + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.17);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + offset);
        osc.stop(now + offset + 0.18);
      });
      setTimeout(() => { try { ctx.close(); } catch {} }, 1200);
    } catch {}
  }

  // 4. Tải nhẹ script ngoài theo nhu cầu (lazy-load TF.js / COCO-SSD / BlazeFace)
  const loadedScripts = new Map();
  function loadExternalScript(src) {
    if (loadedScripts.has(src)) return loadedScripts.get(src);
    const p = new Promise((resolve, reject) => {
      const existing = document.querySelector(`script[src="${src}"]`);
      if (existing) return resolve(true);
      const s = document.createElement("script");
      s.src = src;
      s.async = true;
      s.crossOrigin = "anonymous";
      s.onload = () => resolve(true);
      s.onerror = () => reject(new Error("Không tải được thư viện AI: " + src));
      document.head.appendChild(s);
    });
    loadedScripts.set(src, p);
    return p;
  }

  // 5. Kho localStorage cho phiên giám sát trực tiếp (đồng bộ thêm khi offline hoặc test nhiều tab)
  function readLocalSessions() {
    try {
      const raw = localStorage.getItem(LS_ACTIVE_SESSIONS_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function writeLocalSessions(list) {
    try {
      localStorage.setItem(LS_ACTIVE_SESSIONS_KEY, JSON.stringify((list || []).slice(0, 120)));
    } catch {}
  }

  function upsertLocalSession(sessionObj) {
    if (!sessionObj || !sessionObj.sessionKey) return;
    const list = readLocalSessions();
    const idx = list.findIndex(x => x && x.sessionKey === sessionObj.sessionKey);
    if (idx >= 0) list[idx] = { ...list[idx], ...sessionObj };
    else list.unshift(sessionObj);
    writeLocalSessions(list);
  }

  // 6. Bộ điều phối chống gian lận 8 cấp (đọc động cấu hình antiCheatConfig theo từng đề)
  const ExamProctor = {
    MAX_VIOLATIONS,
    ANTI_CHEAT_PRESETS,
    active: false,
    config: normalizeAntiCheatConfig(null),
    maxViolations: MAX_VIOLATIONS,
    sessionKey: "",
    deviceSessionId: "",
    examId: "",
    examTitle: "",
    studentName: "",
    className: "",
    subject: "vatli",
    grade: "11",
    deviceProfile: null,
    hasCamera: false,
    cameraStatus: "Chưa kiểm tra",
    deviceLabel: "💻 Máy tính",
    aiMode: "none",
    violations: 0,
    violationLogs: [],
    cheatingFlag: "",
    locked: false,
    baselineWidth: 0,
    startedAtMs: 0,
    durationSec: 2700,

    _onForceSubmit: null,
    _onServerTimeSync: null,
    _onStateChange: null,
    _awayTimer: null,
    _awayReason: "",
    _awayType: "",
    _fsRestoreTimeout: null,
    _fsRestoreInterval: null,
    _fsRestoreRemaining: 0,
    _fsGestureHandler: null,
    _lastViolationAt: 0,
    _lastAiAlertAt: 0,
    _absenceStartMs: 0,
    _aiInterval: null,
    _heartbeatInterval: null,
    _stream: null,
    _videoEl: null,
    _model: null,
    _faceDetector: null,
    _unsubSession: null,
    _boundHandlers: {},

    shuffleArrayFisherYates,
    createShuffleOrder,
    reorderByIds,
    detectDeviceProfile,
    playWarningBeep,
    readLocalSessions,
    upsertLocalSession,
    detectAntiCheatPreset,
    normalizeAntiCheatConfig,
    getPresetConfig,
    describeAntiCheatConfig,

    makeSessionKey(examId, className, studentName) {
      const clean = (s) => String(s || "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-zA-Z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .toLowerCase();
      return `${clean(examId || "exam")}__${clean(className || "cls")}__${clean(studentName || "hs")}`;
    },

    getSummaryForResult() {
      const maxVp = Number(this.maxViolations || this.config?.maxViolations || MAX_VIOLATIONS);
      const exceeded = this.violations > maxVp;
      const defaultFlag = exceeded
        ? (this.config?.exceedAction === "warn_only" ? "Cảnh báo đỏ: Vượt ngưỡng vi phạm" : "Vi phạm quy chế thi")
        : "";
      return {
        deviceType: this.deviceProfile?.deviceType || "Máy tính",
        deviceLabel: this.deviceLabel || "💻 Máy tính",
        hasCamera: Boolean(this.hasCamera),
        cameraStatus: this.cameraStatus || "Không có Camera",
        aiMode: this.aiMode || "none",
        violationCount: Number(this.violations || 0),
        maxViolations: maxVp,
        violationLogs: Array.isArray(this.violationLogs) ? [...this.violationLogs] : [],
        cheatingFlag: this.cheatingFlag || defaultFlag,
        proctorSessionKey: this.sessionKey || "",
        antiCheatConfig: normalizeAntiCheatConfig(this.config)
      };
    },

    isFullscreenSupported() {
      const el = document.documentElement;
      return Boolean(el && (typeof el.requestFullscreen === "function" || typeof el.webkitRequestFullscreen === "function"));
    },

    isInFullscreen() {
      return Boolean(document.fullscreenElement || document.webkitFullscreenElement);
    },

    requestFullscreenSafe() {
      try {
        const el = document.documentElement;
        if (this.isInFullscreen()) return Promise.resolve(true);
        if (el.requestFullscreen) {
          return Promise.resolve(el.requestFullscreen()).then(() => this.isInFullscreen()).catch(() => false);
        }
        if (el.webkitRequestFullscreen) {
          el.webkitRequestFullscreen();
          return Promise.resolve(true);
        }
      } catch {}
      return Promise.resolve(false);
    },

    exitFullscreenSafe() {
      try {
        if (document.fullscreenElement && document.exitFullscreen) {
          document.exitFullscreen().catch(() => {});
        } else if (document.webkitFullscreenElement && document.webkitExitFullscreen) {
          document.webkitExitFullscreen();
        }
      } catch {}
    },

    async startSession({
      examId,
      examTitle,
      subject,
      grade,
      studentName,
      className,
      durationSec,
      existingViolations = 0,
      existingLogs = [],
      antiCheatConfig = null,
      onForceSubmit,
      onServerTimeSync,
      onStateChange
    }) {
      this.stopSession(false);

      const cfg = normalizeAntiCheatConfig(antiCheatConfig);
      this.config = cfg;
      this.maxViolations = cfg.maxViolations;

      this.active = true;
      this.locked = false;
      this.examId = String(examId || "");
      this.examTitle = String(examTitle || "");
      this.subject = String(subject || "vatli");
      this.grade = String(grade || "11");
      this.studentName = String(studentName || "Học sinh");
      this.className = String(className || "");
      this.durationSec = Number(durationSec) || 2700;
      this.startedAtMs = Date.now();
      this.violations = Number(existingViolations || 0);
      this.violationLogs = Array.isArray(existingLogs) ? [...existingLogs] : [];
      this.cheatingFlag = "";
      this.deviceProfile = detectDeviceProfile();
      this.deviceSessionId = getOrCreateDeviceSessionId();
      this.sessionKey = this.makeSessionKey(examId, className, studentName);
      this.baselineWidth = window.innerWidth || screen.width || 1024;
      this._onForceSubmit = onForceSubmit || null;
      this._onServerTimeSync = onServerTimeSync || null;
      this._onStateChange = onStateChange || null;
      this._absenceStartMs = 0;
      this._lastViolationAt = 0;
      this._lastAiAlertAt = 0;

      this.hasCamera = false;
      this.cameraStatus = cfg.enableAiCamera ? "Đang khởi tạo..." : "Camera AI tắt theo cấu hình đề";
      this.aiMode = cfg.enableAiCamera
        ? (this.deviceProfile.isMobile ? "mobile_face" : "pc_cocossd")
        : "disabled";
      this.deviceLabel = this.deviceProfile.isMobile ? "📱 Điện thoại" : "💻 Máy tính";

      // Khóa bôi đen & chuột phải nền tảng
      document.body.classList.add("proctor-locked");

      // Cấp 1: Chỉ yêu cầu Toàn màn hình khi cấu hình đề bật requireFullscreenAndTabLock
      if (cfg.requireFullscreenAndTabLock) {
        this.requestFullscreenSafe();
      }

      // Cấp 2-3: Gắn các lớp chặn tương tác & theo dõi rời tab/màn hình theo cấu hình đề
      this._attachSecurityListeners();

      // Khởi tạo giao diện khung giám sát thu nhỏ 120x90px & thanh cảnh báo
      this._mountProctorHud();

      // Cấp 6: Đăng ký phiên thi trên Firebase (serverTimestamp) + kiểm tra 1 thiết bị duy nhất
      await this._registerAndWatchSession();

      // Cấp 8: Chỉ bật Camera AI nếu cấu hình đề bật enableAiCamera
      if (cfg.enableAiCamera) {
        this._initHybridCameraAI();
      } else {
        this._setCameraDisabledMode(Boolean(this.deviceProfile.isMobile));
      }

      // Gửi nhịp tim (heartbeat) định kỳ để giáo viên theo dõi realtime
      this._heartbeatInterval = setInterval(() => {
        if (!this.active) return;
        this._syncSessionToBackend("in_progress");
      }, 15000);
    },

    stopSession(markCompleted = false, finalStatus = "submitted") {
      const wasActive = this.active;
      const prevKey = this.sessionKey;
      this.active = false;
      this.locked = false;

      this._cancelAwayCountdown();
      this._cancelFullscreenAutoRestore();
      if (this._aiInterval) {
        clearInterval(this._aiInterval);
        this._aiInterval = null;
      }
      if (this._heartbeatInterval) {
        clearInterval(this._heartbeatInterval);
        this._heartbeatInterval = null;
      }
      if (this._unsubSession) {
        try { this._unsubSession(); } catch {}
        this._unsubSession = null;
      }

      this._detachSecurityListeners();
      this._stopCameraStream();
      this._unmountProctorHud();
      document.body.classList.remove("proctor-locked");
      this.exitFullscreenSafe();

      if (wasActive && markCompleted && prevKey) {
        this._syncSessionToBackend(finalStatus);
      }
    },

    _attachSecurityListeners() {
      const isEditableTarget = (el) => {
        if (!el) return false;
        const tag = (el.tagName || "").toUpperCase();
        return tag === "INPUT" || tag === "TEXTAREA" || el.isContentEditable;
      };

      this._boundHandlers.contextmenu = (e) => {
        if (!this.active) return;
        e.preventDefault();
        this._showBanner("🔒 Không được phép dùng chuột phải trong khi làm bài thi!", "warning");
      };

      this._boundHandlers.copyCutPaste = (e) => {
        if (!this.active) return;
        if (e.type === "paste" && isEditableTarget(e.target)) return; // Cho phép gõ/dán nhẹ trong ô tự luận nếu cần, chặn copy/cut đề thi
        if (isEditableTarget(e.target) && e.type !== "copy") return;
        e.preventDefault();
        this._showBanner("🔒 Đã khóa sao chép / cắt nội dung đề thi!", "warning");
      };

      this._boundHandlers.selectstart = (e) => {
        if (!this.active) return;
        if (isEditableTarget(e.target)) return;
        e.preventDefault();
      };

      this._boundHandlers.keydown = (e) => {
        if (!this.active) return;
        const k = String(e.key || "").toLowerCase();
        const ctrl = e.ctrlKey || e.metaKey;
        const editable = isEditableTarget(e.target);

        if (e.key === "F12" || (ctrl && e.shiftKey && ["i", "j", "c"].includes(k))) {
          e.preventDefault();
          this._showBanner("🔒 Đã khóa công cụ lập trình (DevTools / F12) trong phòng thi!", "warning");
          return;
        }
        if (ctrl && ["u", "s", "p"].includes(k)) {
          e.preventDefault();
          this._showBanner("🔒 Phím tắt này bị khóa trong phòng thi!", "warning");
          return;
        }
        if (ctrl && ["c", "v", "x"].includes(k) && !editable) {
          e.preventDefault();
          this._showBanner("🔒 Đã khóa thao tác sao chép/dán (Ctrl+C / Ctrl+V)!", "warning");
          return;
        }
        if (e.key === "PrintScreen" || (e.metaKey && e.shiftKey && ["3", "4", "5"].includes(k))) {
          e.preventDefault();
          this.recordViolation("Cố tình chụp màn hình nhanh trong khi làm bài thi");
        }
      };

      this._boundHandlers.keyup = (e) => {
        if (!this.active) return;
        if (e.key === "PrintScreen") {
          try { navigator.clipboard?.writeText?.("Nội dung được bảo vệ bởi hệ thống thi THPT Trần Quốc Tuấn."); } catch {}
          this.recordViolation("Phát hiện nhấn phím chụp màn hình (PrintScreen)");
        }
      };

      const enforceFullAndTab = Boolean(this.config?.requireFullscreenAndTabLock);
      const trackGentleTab = this.config?.preset === "level1";

      this._boundHandlers.visibilitychange = () => {
        if (!this.active || this.locked) return;
        if (!enforceFullAndTab && !trackGentleTab) return;
        if (document.hidden) {
          this._beginAwayCountdown("Rời khỏi tab / chuyển sang ứng dụng khác quá 3 giây", "away");
        } else {
          this._cancelAwayCountdown("away");
        }
      };

      this._boundHandlers.blur = () => {
        if (!this.active || this.locked) return;
        if (!enforceFullAndTab && !trackGentleTab) return;
        // Không phạt khi đang mở hộp thoại chọn file tự luận
        if (window.__tqtSuppressBlurUntil && Date.now() < window.__tqtSuppressBlurUntil) return;
        this._beginAwayCountdown("Chuyển cửa sổ / rời khỏi màn hình làm bài quá 3 giây", "away");
      };

      this._boundHandlers.focus = () => {
        if (!this.active) return;
        this._cancelAwayCountdown("away");
      };

      this._boundHandlers.fullscreenchange = () => {
        if (!this.active || this.locked) return;
        if (!enforceFullAndTab) {
          this._updateFullscreenPrompt(false);
          this._cancelFullscreenAutoRestore();
          return;
        }
        const isFs = this.isInFullscreen();
        this._updateFullscreenPrompt(!isFs);
        if (!isFs) {
          // Cảnh báo ngay khi thí sinh thoát toàn màn hình
          playWarningBeep(false);
          this._showBanner(
            "⚠️ CẢNH BÁO: Bạn vừa thoát chế độ Toàn màn hình! Hãy bật lại ngay trong 3 giây.",
            "danger",
            true
          );
          this._beginAwayCountdown("Thoát chế độ toàn màn hình (Fullscreen) quá 3 giây", "fullscreen");
        } else {
          this._cancelAwayCountdown();
          this._cancelFullscreenAutoRestore();
          this._showBanner("✅ Đã khôi phục chế độ Toàn màn hình — Tiếp tục làm bài!", "warning");
        }
      };

      this._boundHandlers.resize = () => {
        if (!this.active || this.locked) return;
        if (!enforceFullAndTab) return;
        const curW = window.innerWidth || 0;
        if (curW > this.baselineWidth) {
          this.baselineWidth = curW;
          return;
        }
        // Phát hiện chia đôi màn hình trên điện thoại hoặc thu hẹp cửa sổ trình duyệt đột ngột (>= 22%)
        if (this.baselineWidth >= 320 && curW > 0 && curW < this.baselineWidth * 0.78) {
          this._beginAwayCountdown(`Phát hiện thu hẹp/chia đôi màn hình (${curW}px < ${this.baselineWidth}px) quá 3 giây`, "away");
        } else if (curW >= this.baselineWidth * 0.88 && !document.hidden && document.hasFocus()) {
          this._cancelAwayCountdown("away");
        }
      };

      this._boundHandlers.storage = (e) => {
        if (!this.active || e.key !== LS_ACTIVE_SESSIONS_KEY) return;
        const list = readLocalSessions();
        const matched = list.find(x => x && x.sessionKey === this.sessionKey);
        if (matched) this._handleRemoteSessionSnapshot(matched);
      };

      document.addEventListener("contextmenu", this._boundHandlers.contextmenu);
      document.addEventListener("copy", this._boundHandlers.copyCutPaste);
      document.addEventListener("cut", this._boundHandlers.copyCutPaste);
      document.addEventListener("paste", this._boundHandlers.copyCutPaste);
      document.addEventListener("selectstart", this._boundHandlers.selectstart);
      document.addEventListener("keydown", this._boundHandlers.keydown);
      document.addEventListener("keyup", this._boundHandlers.keyup);
      document.addEventListener("visibilitychange", this._boundHandlers.visibilitychange);
      window.addEventListener("blur", this._boundHandlers.blur);
      window.addEventListener("focus", this._boundHandlers.focus);
      document.addEventListener("fullscreenchange", this._boundHandlers.fullscreenchange);
      document.addEventListener("webkitfullscreenchange", this._boundHandlers.fullscreenchange);
      window.addEventListener("resize", this._boundHandlers.resize);
      window.addEventListener("storage", this._boundHandlers.storage);
    },

    _detachSecurityListeners() {
      const h = this._boundHandlers || {};
      if (h.contextmenu) document.removeEventListener("contextmenu", h.contextmenu);
      if (h.copyCutPaste) {
        document.removeEventListener("copy", h.copyCutPaste);
        document.removeEventListener("cut", h.copyCutPaste);
        document.removeEventListener("paste", h.copyCutPaste);
      }
      if (h.selectstart) document.removeEventListener("selectstart", h.selectstart);
      if (h.keydown) document.removeEventListener("keydown", h.keydown);
      if (h.keyup) document.removeEventListener("keyup", h.keyup);
      if (h.visibilitychange) document.removeEventListener("visibilitychange", h.visibilitychange);
      if (h.blur) window.removeEventListener("blur", h.blur);
      if (h.focus) window.removeEventListener("focus", h.focus);
      if (h.fullscreenchange) {
        document.removeEventListener("fullscreenchange", h.fullscreenchange);
        document.removeEventListener("webkitfullscreenchange", h.fullscreenchange);
      }
      if (h.resize) window.removeEventListener("resize", h.resize);
      if (h.storage) window.removeEventListener("storage", h.storage);
      this._boundHandlers = {};
    },

    _beginAwayCountdown(reason, type = "away") {
      // Ưu tiên đếm ngược thoát toàn màn hình không bị ghi đè bởi blur nhẹ
      if (this._awayTimer && this._awayType === "fullscreen" && type !== "fullscreen") return;
      if (this._awayTimer && this._awayType === type) return;
      if (this._awayTimer) clearTimeout(this._awayTimer);
      this._awayReason = reason;
      this._awayType = type;
      this._awayTimer = setTimeout(() => {
        const firedType = this._awayType;
        this._awayTimer = null;
        this._awayType = "";
        if (!this.active || this.locked) return;
        if (firedType === "fullscreen" && this.isInFullscreen()) return;
        this.recordViolation(this._awayReason || "Rời khỏi màn hình làm bài quá 3 giây");
        // Sau khi cảnh báo thoát toàn màn hình: nếu sau 3 giây tiếp theo thí sinh không bật lại -> hệ thống TỰ ĐỘNG BẬT lại Toàn màn hình
        if (
          firedType === "fullscreen" &&
          this.active &&
          !this.locked &&
          this.config?.requireFullscreenAndTabLock &&
          !this.isInFullscreen() &&
          this.isFullscreenSupported()
        ) {
          this._beginFullscreenAutoRestoreCountdown(FS_AUTO_RESTORE_SEC);
        }
      }, AWAY_GRACE_MS);
    },

    _cancelAwayCountdown(onlyType = "") {
      if (onlyType && this._awayType && this._awayType !== onlyType) return;
      if (this._awayTimer) {
        clearTimeout(this._awayTimer);
        this._awayTimer = null;
      }
      this._awayType = "";
    },

    _beginFullscreenAutoRestoreCountdown(seconds = FS_AUTO_RESTORE_SEC) {
      this._cancelFullscreenAutoRestore(false);
      if (!this.active || this.locked || this.isInFullscreen() || !this.isFullscreenSupported()) return;

      const totalSec = Math.max(1, Math.round(Number(seconds) || FS_AUTO_RESTORE_SEC));
      this._fsRestoreRemaining = totalSec;
      this._updateFullscreenPrompt(true);

      const renderCountdownUi = () => {
        if (!this.active || this.locked || this.isInFullscreen()) {
          this._cancelFullscreenAutoRestore();
          return;
        }
        const rem = Math.max(1, this._fsRestoreRemaining);
        const maxVp = Number(this.maxViolations || this.config?.maxViolations || MAX_VIOLATIONS);
        this._showBanner(
          `⚠️ Cảnh báo (${this.violations}/${maxVp}): Bạn chưa bật lại Toàn màn hình! Hệ thống sẽ TỰ ĐỘNG BẬT LẠI sau ${rem} giây...`,
          "danger",
          true
        );
        const btn = document.getElementById("proctorFsResumeBtn");
        if (btn) {
          btn.innerHTML = `⛶ Tự bật Toàn màn hình (${rem}s)`;
        }
      };

      renderCountdownUi();

      this._fsRestoreInterval = setInterval(() => {
        if (!this.active || this.locked || this.isInFullscreen()) {
          this._cancelFullscreenAutoRestore();
          return;
        }
        this._fsRestoreRemaining -= 1;
        if (this._fsRestoreRemaining > 0) {
          renderCountdownUi();
        }
      }, 1000);

      this._fsRestoreTimeout = setTimeout(() => {
        this._fsRestoreTimeout = null;
        if (this._fsRestoreInterval) {
          clearInterval(this._fsRestoreInterval);
          this._fsRestoreInterval = null;
        }
        if (!this.active || this.locked || this.isInFullscreen()) return;
        this._attemptAutoRestoreFullscreen();
      }, totalSec * 1000);
    },

    async _attemptAutoRestoreFullscreen() {
      if (!this.active || this.locked || this.isInFullscreen()) {
        this._cancelFullscreenAutoRestore();
        return;
      }

      // Thử bật lại Toàn màn hình trực tiếp ngay khi hết 3 giây
      const ok = await this.requestFullscreenSafe();
      if (ok || this.isInFullscreen()) {
        this._cancelFullscreenAutoRestore();
        this._updateFullscreenPrompt(false);
        this._showBanner("⛶ Hệ thống đã tự động bật lại chế độ Toàn màn hình!", "warning");
        if (typeof global.showToast === "function") {
          global.showToast("Hệ thống đã tự động bật lại chế độ Toàn màn hình!", "info");
        }
        return;
      }

      // Nếu trình duyệt chặn requestFullscreen() tự động từ bộ hẹn giờ (chính sách User Activation):
      // Khóa che màn hình bài thi bằng lớp phủ bắt buộc và tự bật lại Toàn màn hình ngay ở lần chạm / click / phím đầu tiên bất kỳ đâu
      this._showFullscreenAutoOverlay(true);
      this._attachFsAutoGestureCatcher();
      this._showBanner(
        "🔒 Đã hết 3 giây sau cảnh báo — Chạm bất kỳ đâu trên màn hình để hệ thống tự động bật lại Toàn màn hình!",
        "danger",
        true
      );
    },

    _attachFsAutoGestureCatcher() {
      this._detachFsAutoGestureCatcher();
      this._fsGestureHandler = (e) => {
        if (!this.active || this.locked || this.isInFullscreen()) {
          this._detachFsAutoGestureCatcher();
          this._showFullscreenAutoOverlay(false);
          return;
        }
        // Chặn thao tác làm bài cho đến khi vào lại Toàn màn hình
        if (e && e.cancelable) {
          try { e.preventDefault(); } catch {}
        }
        if (e && typeof e.stopPropagation === "function") {
          try { e.stopPropagation(); } catch {}
        }
        this.restoreFullscreenFromUserAction();
      };
      window.addEventListener("pointerdown", this._fsGestureHandler, true);
      window.addEventListener("click", this._fsGestureHandler, true);
      window.addEventListener("keydown", this._fsGestureHandler, true);
    },

    _detachFsAutoGestureCatcher() {
      if (!this._fsGestureHandler) return;
      window.removeEventListener("pointerdown", this._fsGestureHandler, true);
      window.removeEventListener("click", this._fsGestureHandler, true);
      window.removeEventListener("keydown", this._fsGestureHandler, true);
      this._fsGestureHandler = null;
    },

    async restoreFullscreenFromUserAction() {
      const ok = await this.requestFullscreenSafe();
      if (ok || this.isInFullscreen()) {
        this._cancelAwayCountdown();
        this._cancelFullscreenAutoRestore();
        this._updateFullscreenPrompt(false);
        this._showBanner("⛶ Đã bật lại chế độ Toàn màn hình — Tiếp tục làm bài!", "warning");
      }
      return ok;
    },

    _showFullscreenAutoOverlay(show) {
      const overlay = document.getElementById("proctorFsAutoOverlay");
      if (!overlay) return;
      overlay.classList.toggle("hidden", !show);
      overlay.classList.toggle("flex", Boolean(show));
    },

    _cancelFullscreenAutoRestore(resetButton = true) {
      if (this._fsRestoreTimeout) {
        clearTimeout(this._fsRestoreTimeout);
        this._fsRestoreTimeout = null;
      }
      if (this._fsRestoreInterval) {
        clearInterval(this._fsRestoreInterval);
        this._fsRestoreInterval = null;
      }
      this._fsRestoreRemaining = 0;
      this._detachFsAutoGestureCatcher();
      this._showFullscreenAutoOverlay(false);
      if (resetButton) {
        const btn = document.getElementById("proctorFsResumeBtn");
        if (btn) {
          btn.innerHTML = '⛶ <span class="hidden sm:inline">Bật lại </span>Toàn màn hình';
        }
      }
    },

    recordViolation(reason, evidenceImage = "", source = "security") {
      if (!this.active || this.locked) return;
      const now = Date.now();
      const cooldown = source === "ai" ? AI_ALERT_COOLDOWN_MS : VIOLATION_COOLDOWN_MS;
      if (now - this._lastViolationAt < cooldown && source !== "remote") return;
      this._lastViolationAt = now;

      const maxVp = Number(this.maxViolations || this.config?.maxViolations || MAX_VIOLATIONS);
      const allowPhoto = Boolean(this.config?.saveEvidencePhotos);

      this.violations += 1;
      const photoCount = this.violationLogs.filter(v => Boolean(v.evidenceImage)).length;
      const storedPhoto = (allowPhoto && evidenceImage && photoCount < MAX_EVIDENCE_PHOTOS) ? evidenceImage : "";
      const entry = {
        id: "vp_" + now + "_" + Math.random().toString(36).slice(2, 5),
        timestamp: now,
        count: this.violations,
        source,
        reason: String(reason || "Vi phạm quy chế thi"),
        evidenceImage: storedPhoto
      };
      this.violationLogs = [entry, ...this.violationLogs].slice(0, 25);

      const exceeded = this.violations > maxVp;
      playWarningBeep(exceeded || this.violations >= maxVp);

      this._updateHudStatus(true, entry.reason);
      this._onStateChange?.(this.getSummaryForResult());

      if (exceeded) {
        if (this.config?.exceedAction === "warn_only") {
          // Chế độ "Chỉ ghi nhận cảnh báo đỏ (không thu bài)"
          this.cheatingFlag = "Cảnh báo đỏ: Vượt ngưỡng vi phạm";
          this._syncSessionToBackend("in_progress");
          this._showBanner(
            `🔴 CẢNH BÁO ĐỎ (${this.violations}/${maxVp}): ${entry.reason} — Đã vượt ngưỡng cho phép và ghi nhận về Giáo viên (không tự thu bài).`,
            "danger",
            true
          );
          if (typeof global.showToast === "function") {
            global.showToast(`Cảnh báo đỏ: Đã vượt ngưỡng ${maxVp} lần vi phạm (${this.violations}/${maxVp})!`, "error");
          }
          return;
        }

        // Chế độ "Tự động khóa và thu bài ngay"
        this.locked = true;
        this.cheatingFlag = "Vi phạm quy chế thi";
        this._syncSessionToBackend("violated");
        this._showBanner(
          `🚫 VƯỢT QUÁ NGƯỠNG VI PHẠM (${this.violations}/${maxVp})! Hệ thống đã khóa bài và tự động thu bài lên Firebase.`,
          "danger",
          true
        );
        if (typeof global.showToast === "function") {
          global.showToast(`Vượt quá ${maxVp} lần vi phạm! Bài thi bị gắn nhãn 'Vi phạm quy chế thi' và tự động nộp.`, "error");
        }
        setTimeout(() => {
          if (typeof this._onForceSubmit === "function") {
            this._onForceSubmit({
              reason: "Vi phạm quy chế thi",
              cheatingFlag: "Vi phạm quy chế thi",
              summary: this.getSummaryForResult()
            });
          }
        }, 900);
      } else {
        this._syncSessionToBackend("in_progress");
        const warnTail = this.violations === maxVp
          ? (this.config?.exceedAction === "warn_only"
              ? " — Đã chạm ngưỡng cảnh báo đỏ!"
              : " — CẢNH BÁO CUỐI! Thêm 1 lần nữa sẽ bị khóa và thu bài ngay!")
          : "";
        this._showBanner(
          `⚠️ Cảnh báo vi phạm (${this.violations}/${maxVp}): ${entry.reason}${warnTail}`,
          "danger"
        );
        if (typeof global.showToast === "function") {
          global.showToast(`Cảnh báo vi phạm (${this.violations}/${maxVp}): ${entry.reason}`, "warning");
        }
      }
    },

    // Chụp ảnh bằng chứng nén JPEG 0.5 từ khung hình camera hiện tại (chỉ khi bật saveEvidencePhotos)
    _captureEvidenceSnapshot() {
      try {
        if (!this.config?.saveEvidencePhotos) return "";
        const video = this._videoEl;
        if (!video || !video.videoWidth || !video.videoHeight) return "";
        const w = Math.min(320, video.videoWidth);
        const h = Math.max(90, Math.round((video.videoHeight / video.videoWidth) * w));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(video, 0, 0, w, h);
        return canvas.toDataURL("image/jpeg", 0.5);
      } catch {
        return "";
      }
    },

    // Cấp 8: Camera AI thích ứng theo thiết bị (PC -> COCO-SSD 1.5s; PC không Webcam -> bỏ qua; Mobile -> Face 3s)
    async _initHybridCameraAI() {
      const isMobile = Boolean(this.deviceProfile?.isMobile);
      const hasMediaApi = Boolean(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);

      if (!hasMediaApi) {
        this._setNoCameraMode(isMobile);
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: "user",
            width: { ideal: 320, max: 480 },
            height: { ideal: 240, max: 360 }
          },
          audio: false
        });
        if (!this.active) {
          stream.getTracks().forEach(t => t.stop());
          return;
        }
        this._stream = stream;
        this.hasCamera = true;
        this.cameraStatus = "Đang giám sát AI";
        this.deviceLabel = isMobile ? "📱 Điện thoại (AI Khuôn mặt)" : "💻 Máy tính (AI COCO-SSD)";

        const video = document.getElementById("proctorMiniVideo");
        const pipBox = document.getElementById("proctorMiniPip");
        if (video && pipBox) {
          this._videoEl = video;
          video.srcObject = stream;
          pipBox.classList.remove("hidden");
          await video.play().catch(() => {});
        }
        this._updateHudStatus(false, "Đang giám sát AI");
        this._syncSessionToBackend("in_progress");

        if (isMobile) {
          await this._startMobileFaceProctoring();
        } else {
          await this._startPcCocoSsdProctoring();
        }
      } catch (err) {
        // Máy tính bàn không có Webcam (phòng tin học) hoặc chưa cấp quyền -> KHÔNG chặn học sinh làm bài!
        console.info("Proctor camera unavailable, continuing without camera:", err?.name || err);
        this._setNoCameraMode(isMobile);
      }
    },

    _setNoCameraMode(isMobile) {
      const maxVp = Number(this.maxViolations || this.config?.maxViolations || MAX_VIOLATIONS);
      this.hasCamera = false;
      this.aiMode = "no_camera";
      this.cameraStatus = "Không có Camera";
      this.deviceLabel = isMobile ? "📱 Điện thoại (Không có Camera)" : "💻 Máy tính (Không có Camera)";
      const pipBox = document.getElementById("proctorMiniPip");
      if (pipBox) pipBox.classList.add("hidden");
      const badge = document.getElementById("proctorNoCamPill");
      if (badge) {
        badge.classList.remove("hidden");
        badge.textContent = window.innerWidth <= 640
          ? `🛡️ Không Camera • VP: ${this.violations}/${maxVp}`
          : `🛡️ Chống gian lận • ${this.deviceLabel} • VP: ${this.violations}/${maxVp}`;
      }
      this._syncSessionToBackend("in_progress");
    },

    _setCameraDisabledMode(isMobile) {
      const maxVp = Number(this.maxViolations || this.config?.maxViolations || MAX_VIOLATIONS);
      const desc = describeAntiCheatConfig(this.config);
      this.hasCamera = false;
      this.aiMode = "disabled";
      this.cameraStatus = "Camera AI tắt theo cấu hình đề";
      this.deviceLabel = isMobile ? "📱 Điện thoại (Tắt Camera AI)" : "💻 Máy tính (Tắt Camera AI)";
      const pipBox = document.getElementById("proctorMiniPip");
      if (pipBox) pipBox.classList.add("hidden");
      const badge = document.getElementById("proctorNoCamPill");
      if (badge) {
        badge.classList.remove("hidden");
        badge.textContent = window.innerWidth <= 640
          ? `🛡️ ${desc.presetName} • VP: ${this.violations}/${maxVp}`
          : `🛡️ ${desc.presetName} • Tắt Camera AI • VP: ${this.violations}/${maxVp}`;
      }
      this._syncSessionToBackend("in_progress");
    },

    async _startPcCocoSsdProctoring() {
      this._updateHudStatus(false, "Đang tải AI...");
      try {
        await loadExternalScript("https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.20.0/dist/tf.min.js");
        await loadExternalScript("https://cdn.jsdelivr.net/npm/@tensorflow-models/coco-ssd@2.2.3/dist/coco-ssd.min.js");
        if (!this.active || !global.cocoSsd) return;
        this._model = await global.cocoSsd.load({ base: "lite_mobilenet_v2" });
        if (!this.active) return;
        this._updateHudStatus(false, "Đang giám sát AI");

        // Quét 1,5 giây/lần trên Máy tính
        this._aiInterval = setInterval(async () => {
          if (!this.active || this.locked || !this._model || !this._videoEl || this._videoEl.readyState < 2) return;
          try {
            const preds = await this._model.detect(this._videoEl);
            let personCount = 0;
            let phoneDetected = false;
            let bookDetected = false;

            (preds || []).forEach((p) => {
              const cls = String(p.class || "").toLowerCase();
              const score = Number(p.score || 0);
              if (cls === "person" && score >= 0.45) personCount++;
              else if (cls === "cell phone" && score >= 0.42) phoneDetected = true;
              else if (cls === "book" && score >= 0.48) bookDetected = true;
            });

            const now = Date.now();
            if (personCount === 0) {
              if (!this._absenceStartMs) this._absenceStartMs = now;
              if (now - this._absenceStartMs >= ABSENCE_LIMIT_MS) {
                this._absenceStartMs = now; // Reset để tránh bắn liên tục
                this._triggerAiViolation("AI Camera: Rời khỏi vị trí trước màn hình quá 5 giây");
              }
            } else {
              this._absenceStartMs = 0;
            }

            if (phoneDetected) {
              this._triggerAiViolation("AI Camera: Phát hiện điện thoại (cell phone) trong khung hình");
            } else if (bookDetected) {
              this._triggerAiViolation("AI Camera: Phát hiện sách / tài liệu (book) trong khung hình");
            } else if (personCount > 1) {
              this._triggerAiViolation(`AI Camera: Phát hiện nhiều người (${personCount} người) trong khung hình`);
            }
          } catch {}
        }, 1500);
      } catch (err) {
        console.warn("COCO-SSD load fallback (offline/blocked CDN):", err);
        this.cameraStatus = "Camera bật (AI ngoại tuyến)";
        this._updateHudStatus(false, "Đang giám sát AI");
      }
    },

    async _startMobileFaceProctoring() {
      this._updateHudStatus(false, "Đang bật AI mặt...");
      try {
        // Ưu tiên FaceDetector gốc siêu nhẹ của trình duyệt di động; dự phòng BlazeFace (tắt hoàn toàn COCO-SSD)
        if (typeof global.FaceDetector === "function") {
          this._faceDetector = new global.FaceDetector({ fastMode: true, maxDetectedFaces: 3 });
        } else {
          await loadExternalScript("https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.20.0/dist/tf.min.js");
          await loadExternalScript("https://cdn.jsdelivr.net/npm/@tensorflow-models/blazeface@0.1.0/dist/blazeface.min.js");
          if (this.active && global.blazeface) {
            this._model = await global.blazeface.load();
          }
        }
        if (!this.active) return;
        this._updateHudStatus(false, "Đang giám sát AI");

        // Quét nhẹ 3 giây/lần trên Điện thoại để tránh nóng/lag máy
        this._aiInterval = setInterval(async () => {
          if (!this.active || this.locked || !this._videoEl || this._videoEl.readyState < 2) return;
          try {
            let faceCount = 1;
            if (this._faceDetector) {
              const faces = await this._faceDetector.detect(this._videoEl);
              faceCount = Array.isArray(faces) ? faces.length : 0;
            } else if (this._model && typeof this._model.estimateFaces === "function") {
              const faces = await this._model.estimateFaces(this._videoEl, false);
              faceCount = Array.isArray(faces) ? faces.length : 0;
            } else {
              return;
            }

            const now = Date.now();
            if (faceCount === 0) {
              if (!this._absenceStartMs) this._absenceStartMs = now;
              if (now - this._absenceStartMs >= ABSENCE_LIMIT_MS) {
                this._absenceStartMs = now;
                this._triggerAiViolation("AI Khuôn mặt (Di động): Không thấy thí sinh trước camera quá 5 giây");
              }
            } else {
              this._absenceStartMs = 0;
              if (faceCount > 1) {
                this._triggerAiViolation(`AI Khuôn mặt (Di động): Phát hiện ${faceCount} khuôn mặt (nghi vấn thi hộ)`);
              }
            }
          } catch {}
        }, 3000);
      } catch (err) {
        console.warn("Mobile Face AI load fallback:", err);
        this._updateHudStatus(false, "Đang giám sát AI");
      }
    },

    _triggerAiViolation(reason) {
      const now = Date.now();
      if (now - this._lastAiAlertAt < AI_ALERT_COOLDOWN_MS) return;
      this._lastAiAlertAt = now;
      const snap = this._captureEvidenceSnapshot();
      this.recordViolation(reason, snap, "ai");
    },

    _stopCameraStream() {
      if (this._stream) {
        try { this._stream.getTracks().forEach(t => t.stop()); } catch {}
        this._stream = null;
      }
      if (this._videoEl) {
        try { this._videoEl.srcObject = null; } catch {}
        this._videoEl = null;
      }
    },

    // Cấp 6: Đồng bộ phiên thi với Firestore (serverTimestamp) + khóa 1 thiết bị + nhận lệnh đình chỉ từ xa
    async _registerAndWatchSession() {
      const payload = this._buildSessionPayload("in_progress");
      upsertLocalSession(payload);

      if (global.FirebaseSync?.isConnected?.() && typeof global.FirebaseSync.upsertExamSession === "function") {
        try {
          const existing = await global.FirebaseSync.getExamSession(this.sessionKey);
          if (
            existing &&
            existing.status === "in_progress" &&
            existing.deviceSessionId &&
            existing.deviceSessionId !== this.deviceSessionId &&
            (Date.now() - Number(existing.lastHeartbeatClient || existing.startedAtClient || 0)) < 120000
          ) {
            // Đã có thiết bị khác đang mở bài thi của đúng học sinh này -> khóa chống thi 2 máy
            this._triggerDualDeviceBlock();
            return;
          }
          await global.FirebaseSync.upsertExamSession(payload, true);
          this._unsubSession = global.FirebaseSync.watchExamSession(this.sessionKey, (remote) => {
            this._handleRemoteSessionSnapshot(remote);
          });
        } catch (err) {
          console.warn("Firebase active session sync warning:", err?.message || err);
        }
      }
    },

    _buildSessionPayload(status = "in_progress") {
      const maxVp = Number(this.maxViolations || this.config?.maxViolations || MAX_VIOLATIONS);
      return {
        docType: "exam_session",
        sessionKey: this.sessionKey,
        deviceSessionId: this.deviceSessionId,
        examId: this.examId,
        examTitle: this.examTitle,
        subject: this.subject,
        grade: this.grade,
        studentName: this.studentName,
        className: this.className,
        deviceType: this.deviceProfile?.deviceType || "Máy tính",
        deviceLabel: this.deviceLabel,
        hasCamera: Boolean(this.hasCamera),
        cameraStatus: this.cameraStatus,
        aiMode: this.aiMode,
        antiCheatConfig: normalizeAntiCheatConfig(this.config),
        violations: Number(this.violations || 0),
        maxViolations: maxVp,
        violationLogs: this.violationLogs.slice(0, 20),
        cheatingFlag: this.cheatingFlag || "",
        status,
        startedAtClient: this.startedAtMs,
        lastHeartbeatClient: Date.now(),
        durationSec: this.durationSec
      };
    },

    _syncSessionToBackend(status = "in_progress") {
      if (!this.sessionKey) return;
      const payload = this._buildSessionPayload(status);
      upsertLocalSession(payload);
      if (global.FirebaseSync?.isConnected?.() && typeof global.FirebaseSync.upsertExamSession === "function") {
        global.FirebaseSync.upsertExamSession(payload, false).catch(() => {});
      }
    },

    _handleRemoteSessionSnapshot(remote) {
      if (!this.active || !remote) return;

      // Đồng bộ giờ làm bài chuẩn từ serverTimestamp() của Firebase
      if (remote.startedAtServerMs && typeof this._onServerTimeSync === "function") {
        const elapsedServerSec = Math.max(0, Math.floor((Date.now() - Number(remote.startedAtServerMs)) / 1000));
        this._onServerTimeSync(elapsedServerSec);
      }

      // Kiểm tra lệnh "Đình chỉ / Thu bài ngay" từ xa của Giáo viên
      if ((remote.remoteCommand === "FORCE_SUBMIT" || remote.status === "suspended") && !this.locked) {
        this.locked = true;
        this.cheatingFlag = "Bị đình chỉ / thu bài từ xa bởi Giáo viên";
        this.violationLogs = [
          {
            id: "vp_remote_" + Date.now(),
            timestamp: Date.now(),
            count: this.violations + 1,
            source: "remote",
            reason: "Giáo viên đã ra lệnh Đình chỉ / Thu bài ngay từ xa",
            evidenceImage: this._captureEvidenceSnapshot()
          },
          ...this.violationLogs
        ];
        playWarningBeep(true);
        this._showBanner("🛑 GIÁO VIÊN ĐÃ ĐÌNH CHỈ / THU BÀI TỪ XA! Hệ thống đang tự động nộp bài của bạn.", "danger", true);
        setTimeout(() => {
          if (typeof this._onForceSubmit === "function") {
            this._onForceSubmit({
              reason: "Bị đình chỉ / thu bài từ xa bởi Giáo viên",
              cheatingFlag: "Vi phạm quy chế thi (Đình chỉ từ xa)",
              summary: this.getSummaryForResult()
            });
          }
        }, 700);
        return;
      }

      // Giới hạn 1 thiết bị duy nhất: nếu một thiết bị khác chiếm phiên
      if (
        remote.status === "in_progress" &&
        remote.deviceSessionId &&
        remote.deviceSessionId !== this.deviceSessionId &&
        !this.locked
      ) {
        this._triggerDualDeviceBlock();
      }
    },

    _triggerDualDeviceBlock() {
      this.locked = true;
      playWarningBeep(true);
      this._showBanner(
        "🔒 Phát hiện tài khoản học sinh này đang mở bài thi trên 1 thiết bị khác! Mỗi học sinh chỉ được làm bài trên 1 thiết bị duy nhất.",
        "danger",
        true
      );
      if (typeof this._onForceSubmit === "function") {
        this.cheatingFlag = "Vi phạm quy chế thi (Mở bài trên 2 thiết bị)";
        this._onForceSubmit({
          reason: "Mở bài thi trên 2 thiết bị cùng lúc",
          cheatingFlag: this.cheatingFlag,
          summary: this.getSummaryForResult()
        });
      }
    },

    // Giao diện HUD: Khung Camera 120x90px góc dưới phải + Banner cảnh báo + Nút bật lại Fullscreen + Lớp phủ tự động bật Toàn màn hình
    _mountProctorHud() {
      this._unmountProctorHud();
      const maxVp = Number(this.maxViolations || this.config?.maxViolations || MAX_VIOLATIONS);
      const wrap = document.createElement("div");
      wrap.id = "proctorHudRoot";
      wrap.innerHTML = `
        <div id="proctorAlertBanner" class="hidden fixed top-14 left-1/2 -translate-x-1/2 z-[72] max-w-xl w-[94vw] px-4 py-2.5 rounded-xl shadow-2xl border text-xs sm:text-sm font-extrabold text-center transition"></div>

        <div id="proctorFsAutoOverlay" class="hidden fixed inset-0 z-[70] bg-slate-950/90 backdrop-blur-md items-center justify-center p-4 text-center cursor-pointer"
          onclick="window.ExamProctor?.restoreFullscreenFromUserAction()">
          <div class="max-w-md w-full bg-white rounded-2xl shadow-2xl border-2 border-amber-400 p-6 space-y-4">
            <div class="w-14 h-14 mx-auto rounded-2xl bg-amber-100 text-amber-700 flex items-center justify-center text-3xl font-extrabold animate-bounce">
              ⛶
            </div>
            <h3 class="text-lg sm:text-xl font-extrabold text-slate-900">
              Hệ thống tự động bật lại Toàn màn hình
            </h3>
            <p class="text-xs sm:text-sm text-slate-600 leading-relaxed">
              Đã quá <strong>3 giây sau cảnh báo</strong> nhưng bạn chưa bật lại chế độ Toàn màn hình.
              Bài làm đã được tạm che để đảm bảo quy chế thi. Hãy <strong>chạm / click bất kỳ đâu trên màn hình</strong> (hoặc nhấn phím bất kỳ) để hệ thống tự động đưa bạn trở lại Toàn màn hình ngay lập tức.
            </p>
            <button type="button" onclick="event.stopPropagation(); window.ExamProctor?.restoreFullscreenFromUserAction()"
              class="w-full py-3 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-sm shadow-lg shadow-emerald-600/25 transition">
              ⛶ Bật lại Toàn màn hình &amp; Tiếp tục làm bài
            </button>
          </div>
        </div>

        <button id="proctorFsResumeBtn" type="button" onclick="window.ExamProctor?.restoreFullscreenFromUserAction()"
          class="hidden fixed bottom-2.5 left-2.5 sm:bottom-3 sm:left-3 z-[66] px-2.5 py-1.5 sm:px-3 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-[11px] sm:text-xs font-bold shadow-lg border border-amber-400 transition whitespace-nowrap">
          ⛶ <span class="hidden sm:inline">Bật lại </span>Toàn màn hình
        </button>

        <div id="proctorNoCamPill" class="hidden fixed bottom-2.5 right-2.5 sm:bottom-3 sm:right-3 z-[65] px-2.5 py-1.5 sm:px-3 rounded-xl bg-slate-900/90 text-white text-[10px] sm:text-[11px] font-bold shadow-lg border border-slate-700 backdrop-blur max-w-[54vw] sm:max-w-none truncate">
          🛡️ Giám sát • VP: 0/${maxVp}
        </div>

        <div id="proctorMiniPip" class="hidden fixed bottom-2.5 right-2.5 sm:bottom-3 sm:right-3 z-[65] rounded-xl overflow-hidden shadow-2xl border-2 border-emerald-500 bg-slate-950" style="width:124px;">
          <div class="relative bg-black" style="width:120px;height:90px;">
            <video id="proctorMiniVideo" autoplay muted playsinline style="width:120px;height:90px;object-fit:cover;transform:scaleX(-1);"></video>
            <span id="proctorPipVpBadge" class="absolute top-1 right-1 px-1.5 py-0.5 rounded bg-slate-950/80 text-white font-mono text-[10px] font-extrabold">VP 0/${maxVp}</span>
          </div>
          <div id="proctorPipStatus" class="px-1.5 py-1 bg-emerald-700 text-white text-[10px] font-extrabold text-center truncate">
            ● Đang giám sát AI
          </div>
        </div>
      `;
      document.body.appendChild(wrap);
    },

    _unmountProctorHud() {
      const old = document.getElementById("proctorHudRoot");
      if (old) old.remove();
    },

    _updateFullscreenPrompt(show) {
      const btn = document.getElementById("proctorFsResumeBtn");
      if (btn) btn.classList.toggle("hidden", !show || !this.config?.requireFullscreenAndTabLock);
    },

    _updateHudStatus(isAlert, statusText = "Đang giám sát AI") {
      const maxVp = Number(this.maxViolations || this.config?.maxViolations || MAX_VIOLATIONS);
      const pip = document.getElementById("proctorMiniPip");
      const statusEl = document.getElementById("proctorPipStatus");
      const vpEl = document.getElementById("proctorPipVpBadge");
      const noCamEl = document.getElementById("proctorNoCamPill");

      if (vpEl) {
        vpEl.textContent = `VP ${this.violations}/${maxVp}`;
        vpEl.className = `absolute top-1 right-1 px-1.5 py-0.5 rounded font-mono text-[10px] font-extrabold ${this.violations > 0 ? "bg-rose-600 text-white" : "bg-slate-950/80 text-white"}`;
      }
      if (noCamEl && !noCamEl.classList.contains("hidden")) {
        const isCompact = window.innerWidth <= 640;
        const desc = describeAntiCheatConfig(this.config);
        if (this.aiMode === "disabled") {
          noCamEl.textContent = isCompact
            ? `🛡️ ${desc.presetName} • VP: ${this.violations}/${maxVp}`
            : `🛡️ ${desc.presetName} • Tắt Camera AI • VP: ${this.violations}/${maxVp}`;
        } else {
          noCamEl.textContent = isCompact
            ? `🛡️ Không Camera • VP: ${this.violations}/${maxVp}`
            : `🛡️ ${this.deviceLabel} • VP: ${this.violations}/${maxVp}`;
        }
      }
      if (pip && statusEl) {
        if (isAlert) {
          pip.classList.remove("border-emerald-500");
          pip.classList.add("border-rose-500");
          statusEl.className = "px-1.5 py-1 bg-rose-600 text-white text-[10px] font-extrabold text-center truncate animate-pulse";
          statusEl.textContent = `⚠️ Vi phạm ${this.violations}/${maxVp}`;
          setTimeout(() => {
            if (!this.active || this.locked) return;
            pip.classList.remove("border-rose-500");
            pip.classList.add("border-emerald-500");
            statusEl.className = "px-1.5 py-1 bg-emerald-700 text-white text-[10px] font-extrabold text-center truncate";
            statusEl.textContent = "● Đang giám sát AI";
          }, 3500);
        } else {
          statusEl.textContent = `● ${statusText}`;
        }
      }
    },

    _showBanner(msg, level = "warning", sticky = false) {
      const el = document.getElementById("proctorAlertBanner");
      if (!el) return;
      el.className = `fixed top-14 left-1/2 -translate-x-1/2 z-[68] max-w-xl w-[94vw] px-4 py-2.5 rounded-xl shadow-2xl border text-xs sm:text-sm font-extrabold text-center ${
        level === "danger"
          ? "bg-rose-600 text-white border-rose-300"
          : "bg-amber-100 text-amber-950 border-amber-400"
      }`;
      el.textContent = msg;
      el.classList.remove("hidden");
      if (this._bannerTimer) clearTimeout(this._bannerTimer);
      if (!sticky) {
        this._bannerTimer = setTimeout(() => {
          el.classList.add("hidden");
        }, 4800);
      }
    },

    // Dành cho Giáo viên: Gửi lệnh Đình chỉ / Thu bài ngay từ xa
    async suspendStudentSessionRemotely(sessionKey) {
      if (!sessionKey) return false;
      const list = readLocalSessions();
      const idx = list.findIndex(x => x && x.sessionKey === sessionKey);
      const patch = {
        sessionKey,
        status: "suspended",
        remoteCommand: "FORCE_SUBMIT",
        suspendedBy: "Giáo viên (admin)",
        suspendedAt: Date.now()
      };
      if (idx >= 0) {
        list[idx] = { ...list[idx], ...patch };
      } else {
        list.unshift(patch);
      }
      writeLocalSessions(list);

      if (global.FirebaseSync?.isConnected?.() && typeof global.FirebaseSync.suspendExamSession === "function") {
        await global.FirebaseSync.suspendExamSession(sessionKey, patch);
      }
      return true;
    }
  };

  global.ExamProctor = ExamProctor;
})(window);
