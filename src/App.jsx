import { useState, useEffect, useRef, useCallback } from "react";
import { initializeApp } from "firebase/app";
import { getDatabase, ref, onValue, set } from "firebase/database";
import {
  getAuth,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  sendPasswordResetEmail,
} from "firebase/auth";

// ── Firebase Configuration ────────────────────────────────────────────────────
const firebaseConfig = {
  apiKey: "AIzaSyDyf_UKbsECW06ijzTOXjhiz-j-8dTNTPw",
  authDomain: "tasks-personal-f0750.firebaseapp.com",
  databaseURL: "https://tasks-personal-f0750-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "tasks-personal-f0750",
  storageBucket: "tasks-personal-f0750.firebasestorage.app",
  messagingSenderId: "506702046718",
  appId: "1:506702046718:web:26d109558f3860782e8caf",
  measurementId: "G-0PDDS1E5MK",
};

const firebaseApp = initializeApp(firebaseConfig);
const db = getDatabase(firebaseApp);
const auth = getAuth(firebaseApp);
const DATA_REF = ref(db, "tasks-data");

async function saveData(data) {
  try {
    await set(DATA_REF, data);
  } catch (e) {
    console.error("Firebase save error", e);
  }
}

// ── Utilities & Constants ─────────────────────────────────────────────────────
const uid = () => Math.random().toString(36).slice(2, 10);

const PRIORITY_NEXT = { H: "M", M: "L", L: "H" };
const PRIORITY_COLOR = {
  H: { bg: "#fff3e0", text: "#e65100", border: "#ffb74d" },
  M: { bg: "#fffde7", text: "#b8860b", border: "#ffe082" },
  L: { bg: "#e8f5e9", text: "#2e7d32", border: "#a5d6a7" },
};

// Timeline cycle: (blank) -> Q -> T -> W -> 2 -> (blank)
const TIMELINE_CYCLE = [null, "Q", "T", "W", "2"];
const TIMELINE_META = {
  Q: { label: "Quick (Q)", bg: "#e0f7fa", text: "#006064", border: "#80deea" },
  T: { label: "Today (T)", bg: "#f3e8fd", text: "#8e24aa", border: "#ce93d8" },
  W: { label: "Week (W)", bg: "#e8f0fe", text: "#1a73e8", border: "#90caf9" },
  "2": { label: "Tomorrow (2)", bg: "#fce8e6", text: "#c5221f", border: "#f48fb1" },
};
const TIMELINE_ORDER = { Q: 0, T: 1, W: 2, "2": 3 };

const getTimeline = (t) => t.timeline ?? (t.today === "T" ? "T" : null);

function nextTimeline(curr) {
  const norm = curr || null;
  const idx = TIMELINE_CYCLE.indexOf(norm);
  return TIMELINE_CYCLE[(idx + 1) % TIMELINE_CYCLE.length];
}

function sortActiveTasks(tasks, sort, stakeholders = [], categories = []) {
  const active = tasks.filter((t) => !t.completed);
  const done = tasks.filter((t) => t.completed);
  let s = [...active];

  if (sort === "az") {
    s.sort((a, b) => a.text.localeCompare(b.text));
  } else if (sort === "priority") {
    const o = { H: 0, M: 1, L: 2 };
    s.sort((a, b) => (o[a.priority] ?? 9) - (o[b.priority] ?? 9));
  } else if (sort === "rank") {
    s.sort((a, b) => {
      if (a.rank == null && b.rank == null) return 0;
      if (a.rank == null) return 1;
      if (b.rank == null) return -1;
      return a.rank - b.rank;
    });
  } else if (sort === "timeline") {
    s.sort((a, b) => {
      const ta = getTimeline(a);
      const tb = getTimeline(b);
      const oa = ta != null ? (TIMELINE_ORDER[ta] ?? 9) : 99;
      const ob = tb != null ? (TIMELINE_ORDER[tb] ?? 9) : 99;
      return oa - ob;
    });
  } else if (sort === "stakeholder") {
    const orderMap = new Map(stakeholders.map((st, i) => [st.abbr, i]));
    s.sort((a, b) => {
      const ia = a.stakeholder ? (orderMap.get(a.stakeholder) ?? 998) : 999;
      const ib = b.stakeholder ? (orderMap.get(b.stakeholder) ?? 998) : 999;
      if (ia !== ib) return ia - ib;
      return (a.stakeholder ?? "").localeCompare(b.stakeholder ?? "");
    });
  } else if (sort === "category") {
    const orderMap = new Map(categories.map((cat, i) => [cat.abbr, i]));
    s.sort((a, b) => {
      const ia = a.category ? (orderMap.get(a.category) ?? 998) : 999;
      const ib = b.category ? (orderMap.get(b.category) ?? 998) : 999;
      if (ia !== ib) return ia - ib;
      return (a.category ?? "").localeCompare(b.category ?? "");
    });
  }
  return [...s, ...done];
}

function sortByPriorityThenRank(tasks) {
  const PORD = { H: 0, M: 1, L: 2 };
  return tasks
    .filter((t) => !t.completed)
    .sort((a, b) => {
      const pd = (PORD[a.priority] ?? 9) - (PORD[b.priority] ?? 9);
      if (pd !== 0) return pd;
      if (a.rank == null && b.rank == null) return 0;
      if (a.rank == null) return 1;
      if (b.rank == null) return -1;
      return a.rank - b.rank;
    });
}

function sortByRankThenPriority(tasks) {
  const PORD = { H: 0, M: 1, L: 2 };
  return tasks
    .filter((t) => !t.completed)
    .sort((a, b) => {
      if (a.rank != null && b.rank == null) return -1;
      if (a.rank == null && b.rank != null) return 1;
      if (a.rank != null && b.rank != null && a.rank !== b.rank) return a.rank - b.rank;
      return (PORD[a.priority] ?? 9) - (PORD[b.priority] ?? 9);
    });
}

function applySmartRank(allTasks, taskId, newRank) {
  let tasks = allTasks.map((t) => ({ ...t }));
  const task = tasks.find((t) => t.id === taskId);
  if (!task) return allTasks;
  const oldRank = task.rank;
  if (newRank == null) {
    if (oldRank != null)
      tasks.forEach((t) => {
        if (t.id !== taskId && t.rank != null && t.rank > oldRank) t.rank--;
      });
    task.rank = null;
    return tasks;
  }
  if (oldRank == null) {
    tasks.forEach((t) => {
      if (t.id !== taskId && t.rank != null && t.rank >= newRank) t.rank++;
    });
    task.rank = newRank;
  } else if (newRank < oldRank) {
    tasks.forEach((t) => {
      if (t.id !== taskId && t.rank != null && t.rank >= newRank && t.rank < oldRank) t.rank++;
    });
    task.rank = newRank;
  } else if (newRank > oldRank) {
    tasks.forEach((t) => {
      if (t.id !== taskId && t.rank != null && t.rank > oldRank && t.rank <= newRank) t.rank--;
    });
    task.rank = newRank;
  }
  return tasks;
}

function clearAndCompactRank(allTasks, taskId) {
  const task = allTasks.find((t) => t.id === taskId);
  if (!task || task.rank == null) return allTasks;
  const r = task.rank;
  return allTasks.map((t) => {
    if (t.id === taskId) return { ...t, rank: null };
    if (t.rank != null && t.rank > r) return { ...t, rank: t.rank - 1 };
    return t;
  });
}

function makeDefault() {
  const l1 = uid(),
    l2 = uid(),
    l3 = uid();
  return {
    listOrder: [l1, l2, l3],
    lists: [
      { id: l1, title: "My Tasks", sort: "manual" },
      { id: l2, title: "Work", sort: "manual" },
      { id: l3, title: "Personal", sort: "manual" },
    ],
    stakeholders: [
      { id: uid(), name: "Self", abbr: "ME" },
      { id: uid(), name: "Manager", abbr: "MG" },
    ],
    categories: [
      { id: uid(), name: "Work", abbr: "W" },
      { id: uid(), name: "Personal", abbr: "P" },
    ],
    tasks: [
      { id: uid(), listId: l1, text: "Review project proposal", priority: "H", rank: 1, timeline: "T", stakeholder: "MG", category: "W", completed: false },
      { id: uid(), listId: l1, text: "Send weekly update email", priority: "M", rank: 3, timeline: "W", stakeholder: "ME", category: "W", completed: false },
      { id: uid(), listId: l2, text: "Fix critical bug in prod", priority: "H", rank: 2, timeline: "Q", stakeholder: "ME", category: "W", completed: false },
      { id: uid(), listId: l2, text: "Write unit tests", priority: "L", rank: null, timeline: null, stakeholder: null, category: "W", completed: false },
      { id: uid(), listId: l3, text: "Book dentist appointment", priority: "M", rank: 4, timeline: "2", stakeholder: "ME", category: "P", completed: false },
    ],
  };
}

// ── Login Screen ──────────────────────────────────────────────────────────────
function LoginScreen() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [showReset, setShowReset] = useState(false);
  const [resetEmail, setResetEmail] = useState("");
  const [resetSent, setResetSent] = useState(false);

  const login = async (e) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      await signInWithEmailAndPassword(auth, email, password);
    } catch (err) {
      const msgs = {
        "auth/user-not-found": "No account found with this email.",
        "auth/wrong-password": "Incorrect password.",
        "auth/invalid-email": "Please enter a valid email address.",
        "auth/too-many-requests": "Too many attempts. Try again later.",
        "auth/invalid-credential": "Incorrect email or password.",
      };
      setError(msgs[err.code] ?? "Login failed. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const sendReset = async (e) => {
    e.preventDefault();
    setError("");
    try {
      await sendPasswordResetEmail(auth, resetEmail);
      setResetSent(true);
    } catch {
      setError("Could not send reset email. Check the address and try again.");
    }
  };

  const inputStyle = {
    width: "100%",
    padding: "10px 12px",
    border: "1.5px solid #dadce0",
    borderRadius: 8,
    fontSize: 14,
    outline: "none",
    fontFamily: "inherit",
    boxSizing: "border-box",
    color: "#202124",
  };

  return (
    <div style={{ display: "flex", height: "100vh", alignItems: "center", justifyContent: "center", background: "#f8f9fa", fontFamily: "'Google Sans', Roboto, Arial, sans-serif", padding: 16 }}>
      <div style={{ background: "white", borderRadius: 12, boxShadow: "0 2px 16px rgba(0,0,0,0.12)", padding: "40px 36px", width: "100%", maxWidth: 380 }}>
        <div style={{ textAlign: "center", marginBottom: 28 }}>
          <div style={{ fontSize: 36, marginBottom: 8 }}>✓</div>
          <div style={{ fontSize: 22, fontWeight: 700, color: "#202124" }}>TasksPro</div>
          <div style={{ fontSize: 13, color: "#5f6368", marginTop: 4 }}>
            {showReset ? "Reset your password" : "Sign in to continue"}
          </div>
        </div>

        {!showReset ? (
          <form onSubmit={login}>
            <div style={{ marginBottom: 14 }}>
              <label style={{ fontSize: 12, fontWeight: 600, color: "#5f6368", display: "block", marginBottom: 5 }}>Email</label>
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com" required autoFocus style={inputStyle}
                onFocus={(e) => (e.target.style.borderColor = "#1a73e8")}
                onBlur={(e) => (e.target.style.borderColor = "#dadce0")} />
            </div>
            <div style={{ marginBottom: 6 }}>
              <label style={{ fontSize: 12, fontWeight: 600, color: "#5f6368", display: "block", marginBottom: 5 }}>Password</label>
              <input type="password" value={password} onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••" required style={inputStyle}
                onFocus={(e) => (e.target.style.borderColor = "#1a73e8")}
                onBlur={(e) => (e.target.style.borderColor = "#dadce0")} />
            </div>
            <div style={{ textAlign: "right", marginBottom: 18 }}>
              <button type="button" onClick={() => { setShowReset(true); setResetEmail(email); setError(""); }}
                style={{ background: "none", border: "none", color: "#1a73e8", fontSize: 12, cursor: "pointer", padding: 0, fontFamily: "inherit" }}>
                Forgot password?
              </button>
            </div>
            {error && <div style={{ background: "#fce8e6", color: "#c5221f", borderRadius: 8, padding: "9px 12px", fontSize: 13, marginBottom: 14 }}>{error}</div>}
            <button type="submit" disabled={loading}
              style={{ width: "100%", padding: 11, background: loading ? "#9aa0a6" : "#1a73e8", color: "white", border: "none", borderRadius: 8, fontSize: 15, fontWeight: 600, cursor: loading ? "not-allowed" : "pointer", fontFamily: "inherit" }}>
              {loading ? "Signing in…" : "Sign in"}
            </button>
          </form>
        ) : (
          <>
            {!resetSent ? (
              <form onSubmit={sendReset}>
                <p style={{ fontSize: 13, color: "#5f6368", marginTop: 0, marginBottom: 16 }}>Enter your email and we'll send a password reset link.</p>
                <div style={{ marginBottom: 14 }}>
                  <input type="email" value={resetEmail} onChange={(e) => setResetEmail(e.target.value)}
                    placeholder="you@example.com" required autoFocus style={inputStyle}
                    onFocus={(e) => (e.target.style.borderColor = "#1a73e8")}
                    onBlur={(e) => (e.target.style.borderColor = "#dadce0")} />
                </div>
                {error && <div style={{ background: "#fce8e6", color: "#c5221f", borderRadius: 8, padding: "9px 12px", fontSize: 13, marginBottom: 14 }}>{error}</div>}
                <button type="submit"
                  style={{ width: "100%", padding: 11, background: "#1a73e8", color: "white", border: "none", borderRadius: 8, fontSize: 15, fontWeight: 600, cursor: "pointer", fontFamily: "inherit", marginBottom: 10 }}>
                  Send reset link
                </button>
              </form>
            ) : (
              <div style={{ background: "#e6f4ea", color: "#137333", borderRadius: 8, padding: 16, fontSize: 13, marginBottom: 16, textAlign: "center" }}>
                ✓ Reset email sent! Check your inbox.
              </div>
            )}
            <button onClick={() => { setShowReset(false); setResetSent(false); setError(""); }}
              style={{ width: "100%", padding: 10, background: "none", color: "#5f6368", border: "1.5px solid #dadce0", borderRadius: 8, fontSize: 14, cursor: "pointer", fontFamily: "inherit" }}>
              ← Back to sign in
            </button>
          </>
        )}
      </div>
    </div>
  );
}

// ── Sync Status Dot ───────────────────────────────────────────────────────────
function SyncDot({ status }) {
  const cfg = {
    connecting: { color: "#fbbc04", title: "Connecting…" },
    synced:     { color: "#34a853", title: "Synced — real-time" },
    saving:     { color: "#1a73e8", title: "Saving…" },
    error:      { color: "#ea4335", title: "Sync error" },
  }[status] ?? { color: "#9aa0a6", title: "" };
  return (
    <div title={cfg.title} style={{
      width: 8, height: 8, borderRadius: "50%", background: cfg.color,
      flexShrink: 0, transition: "background 0.3s",
      boxShadow: status === "saving" ? `0 0 0 3px ${cfg.color}33` : "none",
    }} />
  );
}

// ── PriorityBtn ───────────────────────────────────────────────────────────────
function PriorityBtn({ priority, onChange }) {
  const c = PRIORITY_COLOR[priority] ?? PRIORITY_COLOR.M;
  return (
    <button
      onPointerDown={(e) => { e.stopPropagation(); e.preventDefault(); onChange(PRIORITY_NEXT[priority] ?? "H"); }}
      title="Priority — click to cycle"
      style={{
        background: c.bg, color: c.text, border: `1.5px solid ${c.border}`,
        borderRadius: 4, fontWeight: 700, fontSize: 10, lineHeight: "14px",
        padding: "1px 4px", cursor: "pointer", flexShrink: 0, fontFamily: "inherit",
        minWidth: 20, textAlign: "center", userSelect: "none", WebkitTapHighlightColor: "transparent",
      }}
    >{priority ?? "M"}</button>
  );
}

// ── TimelineBtn ───────────────────────────────────────────────────────────────
// Cycles: (blank) -> Q -> T -> W -> 2 -> (blank)
function TimelineBtn({ timeline, onChange }) {
  const val = timeline || null;
  const meta = val ? TIMELINE_META[val] : null;
  return (
    <button
      onPointerDown={(e) => { e.stopPropagation(); e.preventDefault(); onChange(nextTimeline(val)); }}
      title={meta ? `Timeline: ${meta.label} — click to cycle (blank → Q → T → W → 2)` : "Timeline: blank — click to cycle (Q → T → W → 2)"}
      style={{
        background: meta ? meta.bg : "#f8f9fa",
        color: meta ? meta.text : "#bdbdbd",
        border: `1.5px solid ${meta ? meta.border : "#dadce0"}`,
        borderRadius: 4, fontWeight: 700, fontSize: 10, lineHeight: "14px",
        padding: "1px 4px", cursor: "pointer", flexShrink: 0, fontFamily: "inherit",
        minWidth: 22, textAlign: "center", userSelect: "none", WebkitTapHighlightColor: "transparent",
      }}
    >{val ?? "\u00A0"}</button>
  );
}

// ── CodeTagField (used for Category [1-letter] & Stakeholder [2-letter]) ──────
function CodeTagField({ value, options, maxLen, placeholder, titlePrefix, theme, onChange }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value ?? "");
  const inputRef = useRef();

  useEffect(() => {
    if (!editing) setDraft(value ?? "");
  }, [value, editing]);

  const validMap = new Map(options.map((o) => [o.abbr.toUpperCase(), o]));
  const currentOption = value ? validMap.get(value.toUpperCase()) : null;

  const commit = (raw) => {
    setEditing(false);
    const clean = (raw ?? "").trim().toUpperCase();
    if (!clean) {
      onChange(null);
      return;
    }
    if (validMap.has(clean)) {
      onChange(clean);
    } else {
      setDraft(value ?? "");
    }
  };

  const widthPx = maxLen === 1 ? 24 : 32;

  if (editing) {
    return (
      <div style={{ position: "relative", flexShrink: 0 }} onClick={(e) => e.stopPropagation()}>
        <input
          ref={inputRef}
          value={draft}
          maxLength={maxLen}
          onChange={(e) => {
            const v = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "");
            setDraft(v);
            if (v.length === maxLen && validMap.has(v)) {
              commit(v);
            }
          }}
          onBlur={() => commit(draft)}
          onKeyDown={(e) => {
            if (e.key === "Enter") { e.preventDefault(); commit(draft); }
            if (e.key === "Escape") { setEditing(false); setDraft(value ?? ""); }
          }}
          style={{
            width: widthPx, fontSize: 10, fontWeight: 700, textAlign: "center",
            border: `1.5px solid ${theme.activeBorder}`, borderRadius: 4,
            padding: "1px 2px", lineHeight: "14px", outline: "none",
            background: theme.activeBg, color: theme.activeText, fontFamily: "inherit",
            textTransform: "uppercase",
          }}
          autoFocus
        />
        {options.length > 0 && (
          <div
            onMouseDown={(e) => e.preventDefault()}
            style={{
              position: "absolute", top: "100%", left: 0, zIndex: 50, marginTop: 3,
              background: "white", border: "1px solid #dadce0", borderRadius: 6,
              boxShadow: "0 4px 12px rgba(0,0,0,0.14)", minWidth: 130, maxHeight: 160,
              overflowY: "auto", padding: "3px 0",
            }}
          >
            <div
              onClick={() => commit("")}
              style={{ padding: "5px 10px", fontSize: 11, color: "#9aa0a6", cursor: "pointer" }}
            >
              — None —
            </div>
            {options.map((opt) => (
              <div
                key={opt.id}
                onClick={() => commit(opt.abbr)}
                style={{
                  padding: "5px 10px", fontSize: 11, cursor: "pointer",
                  display: "flex", alignItems: "center", gap: 6,
                  background: value === opt.abbr ? theme.activeBg : "transparent",
                  color: "#202124",
                }}
              >
                <span style={{ fontWeight: 700, color: theme.activeText, minWidth: 22 }}>{opt.abbr}</span>
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{opt.name}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <button
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        setEditing(true);
        setTimeout(() => inputRef.current?.select(), 30);
      }}
      title={currentOption ? `${titlePrefix}: ${currentOption.name} (${currentOption.abbr})` : `Set ${titlePrefix} (${options.map((o) => o.abbr).join(", ") || "none configured"})`}
      style={{
        minWidth: widthPx, fontSize: 10, fontWeight: 700, lineHeight: "14px",
        textAlign: "center",
        border: `1.5px solid ${currentOption ? theme.activeBorder : "#dadce0"}`,
        borderRadius: 4, padding: "1px 3px",
        background: currentOption ? theme.activeBg : "#f8f9fa",
        color: currentOption ? theme.activeText : "#bdbdbd",
        cursor: "pointer", fontFamily: "inherit", flexShrink: 0,
        WebkitTapHighlightColor: "transparent",
      }}
    >
      {currentOption ? currentOption.abbr : placeholder}
    </button>
  );
}

const CATEGORY_THEME = { activeBg: "#e6f4ea", activeText: "#137333", activeBorder: "#81c995" };
const STAKEHOLDER_THEME = { activeBg: "#eef2ff", activeText: "#3730a3", activeBorder: "#a5b4fc" };

// ── RankField ─────────────────────────────────────────────────────────────────
function RankField({ rank, onChange }) {
  const [editing, setEditing] = useState(false);
  const [val, setVal] = useState(rank ?? "");
  const inputRef = useRef();
  useEffect(() => { if (!editing) setVal(rank ?? ""); }, [rank, editing]);
  const commit = () => {
    setEditing(false);
    if (val === "" || val == null) { onChange(null); return; }
    const n = parseInt(val, 10);
    if (!isNaN(n) && n > 0) onChange(n);
    else { onChange(null); setVal(""); }
  };
  if (editing) return (
    <input ref={inputRef} type="number" min={1} value={val}
      onChange={(e) => setVal(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === "Enter") commit(); if (e.key === "Escape") { setEditing(false); setVal(rank ?? ""); } }}
      onClick={(e) => e.stopPropagation()}
      style={{ width: 38, fontSize: 11, textAlign: "center", border: "1.5px solid #1a73e8", borderRadius: 4, padding: "1px 2px", outline: "none", background: "#e8f0fe", color: "#1a73e8", fontFamily: "inherit", flexShrink: 0 }}
      autoFocus />
  );
  return (
    <button
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => { e.stopPropagation(); setEditing(true); setTimeout(() => inputRef.current?.select(), 40); }}
      title="Click to set rank"
      style={{
        minWidth: 38, fontSize: 11, textAlign: "center",
        border: `1.5px solid ${rank != null ? "#1a73e8" : "#dadce0"}`,
        borderRadius: 4, padding: "1px 3px",
        background: rank != null ? "#e8f0fe" : "#f8f9fa",
        color: rank != null ? "#1a73e8" : "#9aa0a6",
        cursor: "pointer", fontFamily: "inherit", flexShrink: 0,
        WebkitTapHighlightColor: "transparent",
      }}
    >{rank != null ? `#${rank}` : "—"}</button>
  );
}

// ── InlineText ────────────────────────────────────────────────────────────────
function InlineText({ value, onSave, multiline = false, textStyle = {}, placeholder = "" }) {
  const [editing, setEditing] = useState(false);
  const [val, setVal] = useState(value);
  useEffect(() => { if (!editing) setVal(value); }, [value, editing]);
  const commit = () => {
    setEditing(false);
    if (val.trim()) onSave(val.trim());
    else setVal(value);
  };
  if (editing) {
    if (multiline) return (
      <textarea value={val} onChange={(e) => setVal(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); commit(); } if (e.key === "Escape") { setEditing(false); setVal(value); } }}
        rows={2} autoFocus
        style={{ flex: 1, border: "none", borderBottom: "2px solid #1a73e8", outline: "none", fontSize: 14, background: "transparent", fontFamily: "inherit", color: "#202124", minWidth: 0, resize: "none", lineHeight: "1.4", ...textStyle }} />
    );
    return (
      <input value={val} onChange={(e) => setVal(e.target.value)} onBlur={commit} autoFocus
        onKeyDown={(e) => { if (e.key === "Enter") commit(); if (e.key === "Escape") { setEditing(false); setVal(value); } }}
        style={{ flex: 1, border: "none", borderBottom: "2px solid #1a73e8", outline: "none", fontSize: 14, background: "transparent", fontFamily: "inherit", color: "#202124", minWidth: 0, ...textStyle }} />
    );
  }
  return (
    <span onDoubleClick={() => setEditing(true)} title="Double-click to edit"
      style={{ flex: 1, fontSize: 14, cursor: "text", minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", lineHeight: "1.4", ...textStyle }}>
      {value || <span style={{ color: "#9aa0a6" }}>{placeholder}</span>}
    </span>
  );
}

// ── TaskRow ───────────────────────────────────────────────────────────────────
// Presentation order: Category -> Text -> Stakeholder -> Timeline -> Rank (plus Priority & Delete)
function TaskRow({
  task, stakeholders, categories,
  onUpdate, onDelete, onComplete, onRank, onPriority, onTimeline, onStakeholder, onCategory,
  isDragging, onDragStart, onDragEnd, onDragOver, onDrop,
}) {
  return (
    <div draggable
      onDragStart={(e) => { e.dataTransfer.setData("taskId", task.id); onDragStart(task.id); }}
      onDragEnd={onDragEnd}
      onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); onDragOver(task.id); }}
      onDrop={(e) => { e.preventDefault(); e.stopPropagation(); onDrop(task.id); }}
      style={{ display: "flex", alignItems: "center", gap: 4, padding: "8px 8px", background: isDragging ? "#e8f0fe" : "white", borderBottom: "1px solid #f1f3f4", cursor: "grab", opacity: task.completed ? 0.65 : 1, minWidth: 0 }}>
      <input type="checkbox" checked={task.completed} onChange={() => onComplete(task.id)}
        onClick={(e) => e.stopPropagation()}
        style={{ accentColor: "#1a73e8", flexShrink: 0, width: 15, height: 15, cursor: "pointer" }} />
      <CodeTagField
        value={task.category}
        options={categories}
        maxLen={1}
        placeholder="C"
        titlePrefix="Category"
        theme={CATEGORY_THEME}
        onChange={(c) => onCategory(task.id, c)}
      />
      <InlineText value={task.text} onSave={(t) => onUpdate(task.id, { text: t })} multiline={false}
        textStyle={task.completed ? { textDecoration: "line-through", color: "#9aa0a6" } : { color: "#202124" }} placeholder="Task" />
      <CodeTagField
        value={task.stakeholder}
        options={stakeholders}
        maxLen={2}
        placeholder="ST"
        titlePrefix="Stakeholder"
        theme={STAKEHOLDER_THEME}
        onChange={(s) => onStakeholder(task.id, s)}
      />
      <TimelineBtn timeline={getTimeline(task)} onChange={(v) => onTimeline(task.id, v)} />
      <RankField rank={task.rank} onChange={(r) => onRank(task.id, r)} />
      <PriorityBtn priority={task.priority} onChange={(p) => onPriority(task.id, p)} />
      <button onClick={(e) => { e.stopPropagation(); onDelete(task.id); }}
        style={{ background: "none", border: "none", cursor: "pointer", color: "#bdbdbd", fontSize: 17, padding: "0 2px", lineHeight: 1, flexShrink: 0 }}
        title="Delete">×</button>
    </div>
  );
}

// ── NewTask ───────────────────────────────────────────────────────────────────
function NewTask({ onAdd, stakeholders, categories }) {
  const [text, setText] = useState("");
  const [priority, setPriority] = useState("M");
  const [timeline, setTimeline] = useState(null);
  const [stakeholder, setStakeholder] = useState(null);
  const [category, setCategory] = useState(null);

  const submit = () => {
    if (!text.trim()) return;
    onAdd({ text: text.trim(), priority, timeline, stakeholder, category });
    setText("");
    setPriority("M");
    setTimeline(null);
    setStakeholder(null);
    setCategory(null);
  };

  return (
    <div style={{ display: "flex", alignItems: "center", gap: 4, padding: "7px 8px", borderTop: "1px solid #f1f3f4", background: "#fafafa", flexShrink: 0 }}>
      <span style={{ color: "#9aa0a6", fontSize: 16, flexShrink: 0 }}>+</span>
      <CodeTagField
        value={category}
        options={categories}
        maxLen={1}
        placeholder="C"
        titlePrefix="Category"
        theme={CATEGORY_THEME}
        onChange={setCategory}
      />
      <input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") submit(); }}
        placeholder="Add a task"
        style={{ flex: 1, border: "none", outline: "none", fontSize: 13, background: "transparent", fontFamily: "inherit", color: "#202124", minWidth: 0 }} />
      <CodeTagField
        value={stakeholder}
        options={stakeholders}
        maxLen={2}
        placeholder="ST"
        titlePrefix="Stakeholder"
        theme={STAKEHOLDER_THEME}
        onChange={setStakeholder}
      />
      <TimelineBtn timeline={timeline} onChange={setTimeline} />
      <PriorityBtn priority={priority} onChange={setPriority} />
      <button onClick={submit}
        style={{ background: "#1a73e8", color: "white", border: "none", borderRadius: 4, fontSize: 12, padding: "3px 7px", cursor: "pointer", fontFamily: "inherit", flexShrink: 0 }}>Add</button>
    </div>
  );
}

// ── ListCard ──────────────────────────────────────────────────────────────────
function ListCard({
  list, tasks, stakeholders, categories,
  onAddTask, onUpdateTask, onDeleteTask, onCompleteTask,
  onRank, onPriority, onTimeline, onStakeholder, onCategory,
  onDeleteList, onRenameList, onSortChange,
  onTaskDragStart, onTaskDragEnd, onTaskDragOver, onTaskDrop,
  onListDragStart, onListDragEnd, onListDragOver, onListDrop,
  isListDragging, draggingTaskId,
}) {
  const [completedOpen, setCompletedOpen] = useState(false);
  const sorted = sortActiveTasks(tasks, list.sort, stakeholders, categories);
  const active = sorted.filter((t) => !t.completed);
  const done = sorted.filter((t) => t.completed);

  return (
    <div onDragOver={(e) => { e.preventDefault(); onListDragOver(list.id); }} onDrop={(e) => { e.preventDefault(); onListDrop(list.id); }}
      style={{ width: 450, minWidth: 450, flexShrink: 0, background: "white", borderRadius: 8, border: `2px solid ${isListDragging ? "#1a73e8" : "#e0e0e0"}`, boxShadow: "0 1px 3px rgba(0,0,0,0.07)", display: "flex", flexDirection: "column", maxHeight: "calc(100vh - 80px)" }}>
      <div draggable
        onDragStart={(e) => { e.dataTransfer.setData("listId", list.id); onListDragStart(list.id); }}
        onDragEnd={onListDragEnd}
        style={{ display: "flex", alignItems: "center", gap: 6, padding: "9px 10px", borderBottom: "1px solid #f1f3f4", background: "#f8f9fa", cursor: "grab", flexShrink: 0, borderRadius: "6px 6px 0 0" }}>
        <span style={{ color: "#bdbdbd", fontSize: 12, flexShrink: 0 }}>⠿</span>
        <InlineText value={list.title} onSave={(t) => onRenameList(list.id, t)} textStyle={{ fontWeight: 600, color: "#202124" }} placeholder="List name" />
        <select value={list.sort} onChange={(e) => onSortChange(list.id, e.target.value)} onClick={(e) => e.stopPropagation()}
          style={{ fontSize: 11, border: "1px solid #dadce0", borderRadius: 4, padding: "2px 3px", background: "white", color: "#5f6368", cursor: "pointer", fontFamily: "inherit", flexShrink: 0 }}>
          <option value="manual">Manual</option>
          <option value="az">A→Z</option>
          <option value="priority">Priority</option>
          <option value="rank">Rank</option>
          <option value="timeline">Timeline</option>
          <option value="stakeholder">Stakeholder</option>
          <option value="category">Category</option>
        </select>
        <button onClick={() => onDeleteList(list.id)} style={{ background: "none", border: "none", cursor: "pointer", color: "#bdbdbd", fontSize: 17, padding: "0 2px", lineHeight: 1, flexShrink: 0 }} title="Delete list">×</button>
      </div>
      <div style={{ flex: 1, overflowY: "auto" }}>
        {active.length === 0 && <div style={{ padding: "18px 10px", color: "#9aa0a6", fontSize: 13, textAlign: "center" }}>No tasks yet</div>}
        {active.map((t) => (
          <TaskRow key={t.id} task={t} stakeholders={stakeholders} categories={categories}
            isDragging={draggingTaskId === t.id}
            onUpdate={onUpdateTask} onDelete={onDeleteTask} onComplete={onCompleteTask}
            onRank={onRank} onPriority={onPriority} onTimeline={onTimeline}
            onStakeholder={onStakeholder} onCategory={onCategory}
            onDragStart={onTaskDragStart} onDragEnd={onTaskDragEnd}
            onDragOver={(overId) => onTaskDragOver(overId, list.id)}
            onDrop={(overId) => onTaskDrop(overId, list.id)} />
        ))}
        {done.length > 0 && (
          <>
            <button onClick={() => setCompletedOpen((o) => !o)}
              style={{ width: "100%", textAlign: "left", padding: "5px 10px", background: "#f8f9fa", border: "none", borderTop: "1px solid #f1f3f4", fontSize: 12, color: "#5f6368", cursor: "pointer", fontFamily: "inherit", display: "flex", alignItems: "center", gap: 4 }}>
              <span style={{ display: "inline-block", transform: completedOpen ? "rotate(90deg)" : "none", transition: "transform .2s" }}>▶</span>
               Completed ({done.length})
            </button>
            {completedOpen && done.map((t) => (
              <TaskRow key={t.id} task={t} stakeholders={stakeholders} categories={categories}
                isDragging={false}
                onUpdate={onUpdateTask} onDelete={onDeleteTask} onComplete={onCompleteTask}
                onRank={onRank} onPriority={onPriority} onTimeline={onTimeline}
                onStakeholder={onStakeholder} onCategory={onCategory}
                onDragStart={onTaskDragStart} onDragEnd={onTaskDragEnd}
                onDragOver={(overId) => onTaskDragOver(overId, list.id)}
                onDrop={(overId) => onTaskDrop(overId, list.id)} />
            ))}
          </>
        )}
      </div>
      <NewTask stakeholders={stakeholders} categories={categories} onAdd={(payload) => onAddTask(list.id, payload)} />
    </div>
  );
}

// ── Shared Summary Row (used across Summary, Priority, Timeline, Stakeholder, Category views) ──
function SummaryTaskRow({
  task, lists, stakeholders, categories, showListName = false, showLeadingRank = false,
  onComplete, onRank, onPriority, onTimeline, onStakeholder, onCategory, onUpdateTask,
}) {
  const listName = lists?.find((l) => l.id === task.listId)?.title ?? "";
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "10px 12px", background: "white", borderRadius: 8, border: "1px solid #e0e0e0", marginBottom: 6, boxShadow: "0 1px 2px rgba(0,0,0,0.05)", opacity: task.completed ? 0.65 : 1 }}>
      {showLeadingRank && (
        <span style={{ fontSize: 12, color: "#1a73e8", fontWeight: 700, minWidth: 26, flexShrink: 0 }}>#{task.rank}</span>
      )}
      <input type="checkbox" checked={task.completed} onChange={() => onComplete(task.id)}
        style={{ accentColor: "#1a73e8", flexShrink: 0, width: 15, height: 15, cursor: "pointer" }} />
      <CodeTagField
        value={task.category}
        options={categories}
        maxLen={1}
        placeholder="C"
        titlePrefix="Category"
        theme={CATEGORY_THEME}
        onChange={(c) => onCategory(task.id, c)}
      />
      <InlineText value={task.text} onSave={(t) => onUpdateTask(task.id, { text: t })} multiline={false}
        textStyle={task.completed ? { textDecoration: "line-through", color: "#9aa0a6" } : { color: "#202124" }} placeholder="Task" />
      {showListName && (
        <span style={{ fontSize: 11, color: "#9aa0a6", flexShrink: 0, maxWidth: 90, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{listName}</span>
      )}
      <CodeTagField
        value={task.stakeholder}
        options={stakeholders}
        maxLen={2}
        placeholder="ST"
        titlePrefix="Stakeholder"
        theme={STAKEHOLDER_THEME}
        onChange={(s) => onStakeholder(task.id, s)}
      />
      <TimelineBtn timeline={getTimeline(task)} onChange={(v) => onTimeline(task.id, v)} />
      <RankField rank={task.rank} onChange={(r) => onRank(task.id, r)} />
      <PriorityBtn priority={task.priority} onChange={(p) => onPriority(task.id, p)} />
    </div>
  );
}

// ── SummaryView ───────────────────────────────────────────────────────────────
function SummaryView({ allTasks, stakeholders, categories, onComplete, onRank, onPriority, onTimeline, onStakeholder, onCategory, onUpdateTask }) {
  const ranked = allTasks.filter((t) => t.rank != null && !t.completed).sort((a, b) => a.rank - b.rank);
  return (
    <div style={{ padding: "20px 24px", maxWidth: 740 }}>
      <h2 style={{ margin: "0 0 4px", fontSize: 18, fontWeight: 600, color: "#202124" }}>⭐ Focus Summary</h2>
      <p style={{ margin: "0 0 16px", fontSize: 13, color: "#5f6368" }}>Ranked tasks — double-tap text to edit</p>
      {ranked.length === 0
        ? <div style={{ padding: 24, background: "white", borderRadius: 8, border: "1px solid #e0e0e0", color: "#9aa0a6", fontSize: 14, textAlign: "center" }}>No ranked tasks yet. Click — on any task to assign a rank.</div>
        : ranked.map((task) => (
          <SummaryTaskRow key={task.id} task={task} stakeholders={stakeholders} categories={categories}
            showLeadingRank
            onComplete={onComplete} onRank={onRank} onPriority={onPriority} onTimeline={onTimeline}
            onStakeholder={onStakeholder} onCategory={onCategory} onUpdateTask={onUpdateTask} />
        ))
      }
    </div>
  );
}

// ── PrioritySummaryView ───────────────────────────────────────────────────────
function PrioritySummaryView({ allTasks, stakeholders, categories, onComplete, onRank, onPriority, onTimeline, onStakeholder, onCategory, onUpdateTask }) {
  const sorted = sortByPriorityThenRank(allTasks);
  const PLABEL = {
    H: { label: "High Priority",   color: "#e65100", bg: "#fff3e0", border: "#ffb74d" },
    M: { label: "Medium Priority", color: "#b8860b", bg: "#fffde7", border: "#ffe082" },
    L: { label: "Low Priority",    color: "#2e7d32", bg: "#e8f5e9", border: "#a5d6a7" },
  };
  let lastPriority = null;
  return (
    <div style={{ padding: "20px 24px", maxWidth: 740 }}>
      <h2 style={{ margin: "0 0 4px", fontSize: 18, fontWeight: 600, color: "#202124" }}>🎯 Priority Summary</h2>
      <p style={{ margin: "0 0 16px", fontSize: 13, color: "#5f6368" }}>All tasks by priority (H→M→L), then by rank — double-tap text to edit</p>
      {sorted.length === 0
        ? <div style={{ padding: 24, background: "white", borderRadius: 8, border: "1px solid #e0e0e0", color: "#9aa0a6", fontSize: 14, textAlign: "center" }}>No active tasks yet.</div>
        : sorted.map((task) => {
            const showHeader = task.priority !== lastPriority;
            lastPriority = task.priority;
            const pc = PLABEL[task.priority] ?? PLABEL.M;
            return (
              <div key={task.id}>
                {showHeader && (
                  <div style={{ display: "flex", alignItems: "center", gap: 8, margin: "16px 0 8px", paddingBottom: 5, borderBottom: `2px solid ${pc.border}` }}>
                    <span style={{ fontSize: 12, fontWeight: 700, color: pc.color, background: pc.bg, border: `1.5px solid ${pc.border}`, borderRadius: 4, padding: "2px 10px" }}>{pc.label}</span>
                  </div>
                )}
                <SummaryTaskRow task={task} stakeholders={stakeholders} categories={categories}
                  onComplete={onComplete} onRank={onRank} onPriority={onPriority} onTimeline={onTimeline}
                  onStakeholder={onStakeholder} onCategory={onCategory} onUpdateTask={onUpdateTask} />
              </div>
            );
          })
      }
    </div>
  );
}

// ── TimelineView (formerly TodayView) ─────────────────────────────────────────
function TimelineView({ allTasks, lists, stakeholders, categories, onComplete, onRank, onPriority, onTimeline, onStakeholder, onCategory, onUpdateTask }) {
  const [selectedTimeline, setSelectedTimeline] = useState("T");

  const filtered = allTasks.filter((t) => getTimeline(t) === selectedTimeline);
  const active = sortByRankThenPriority(filtered);
  const done = filtered.filter((t) => t.completed);

  return (
    <div style={{ padding: "20px 24px", maxWidth: 740 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 4, flexWrap: "wrap" }}>
        <h2 style={{ margin: 0, fontSize: 18, fontWeight: 600, color: "#202124" }}>📅 Timeline</h2>
        <select
          value={selectedTimeline}
          onChange={(e) => setSelectedTimeline(e.target.value)}
          style={{
            fontSize: 13, fontWeight: 600, padding: "6px 12px", borderRadius: 8,
            border: "1.5px solid #1a73e8", background: "#e8f0fe", color: "#1a73e8",
            cursor: "pointer", fontFamily: "inherit",
          }}
        >
          <option value="T">Today (T)</option>
          <option value="2">Tomorrow (2)</option>
          <option value="Q">Quick (Q)</option>
          <option value="W">Week (W)</option>
        </select>
      </div>
      <p style={{ margin: "0 0 16px", fontSize: 13, color: "#5f6368" }}>
        Tasks tagged "{selectedTimeline}" — sorted by rank, then priority. Click the timeline badge to cycle (blank → Q → T → W → 2).
      </p>
      {filtered.length === 0 ? (
        <div style={{ padding: 24, background: "white", borderRadius: 8, border: "1px solid #e0e0e0", color: "#9aa0a6", fontSize: 14, textAlign: "center" }}>
          No tasks marked "{selectedTimeline}". Click the timeline toggle on any task to cycle to "{selectedTimeline}".
        </div>
      ) : (
        <>
          {active.map((task) => (
            <SummaryTaskRow key={task.id} task={task} lists={lists} stakeholders={stakeholders} categories={categories}
              showListName
              onComplete={onComplete} onRank={onRank} onPriority={onPriority} onTimeline={onTimeline}
              onStakeholder={onStakeholder} onCategory={onCategory} onUpdateTask={onUpdateTask} />
          ))}
          {done.length > 0 && (
            <>
              <div style={{ fontSize: 12, color: "#5f6368", margin: "16px 0 8px" }}>Completed ({done.length})</div>
              {done.map((task) => (
                <SummaryTaskRow key={task.id} task={task} lists={lists} stakeholders={stakeholders} categories={categories}
                  showListName
                  onComplete={onComplete} onRank={onRank} onPriority={onPriority} onTimeline={onTimeline}
                  onStakeholder={onStakeholder} onCategory={onCategory} onUpdateTask={onUpdateTask} />
              ))}
            </>
          )}
        </>
      )}
    </div>
  );
}

// ── TagFilteredView (shared for Stakeholder Filter View & Category Filter View) ─
function TagFilteredView({
  title, icon, items, fieldKey, emptyConfigMsg,
  allTasks, lists, stakeholders, categories,
  onComplete, onRank, onPriority, onTimeline, onStakeholder, onCategory, onUpdateTask,
}) {
  const [selectedAbbr, setSelectedAbbr] = useState(items[0]?.abbr ?? "");

  useEffect(() => {
    if (items.length === 0) {
      setSelectedAbbr("");
    } else if (!items.some((i) => i.abbr === selectedAbbr)) {
      setSelectedAbbr(items[0].abbr);
    }
  }, [items, selectedAbbr]);

  const filtered = selectedAbbr
    ? allTasks.filter((t) => (t[fieldKey] ?? "").toUpperCase() === selectedAbbr.toUpperCase())
    : [];
  const active = sortByRankThenPriority(filtered);
  const done = filtered.filter((t) => t.completed);
  const selectedObj = items.find((i) => i.abbr === selectedAbbr);

  return (
    <div style={{ padding: "20px 24px", maxWidth: 740 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 4, flexWrap: "wrap" }}>
        <h2 style={{ margin: 0, fontSize: 18, fontWeight: 600, color: "#202124" }}>{icon} {title}</h2>
        {items.length > 0 && (
          <select
            value={selectedAbbr}
            onChange={(e) => setSelectedAbbr(e.target.value)}
            style={{
              fontSize: 13, fontWeight: 600, padding: "6px 12px", borderRadius: 8,
              border: "1.5px solid #1a73e8", background: "#e8f0fe", color: "#1a73e8",
              cursor: "pointer", fontFamily: "inherit",
            }}
          >
            {items.map((item) => (
              <option key={item.id} value={item.abbr}>
                {item.abbr} — {item.name}
              </option>
            ))}
          </select>
        )}
      </div>
      <p style={{ margin: "0 0 16px", fontSize: 13, color: "#5f6368" }}>
        {selectedObj
          ? `Showing tasks tagged "${selectedObj.abbr}" (${selectedObj.name}) — sorted by rank, then priority.`
          : emptyConfigMsg}
      </p>

      {items.length === 0 ? (
        <div style={{ padding: 24, background: "white", borderRadius: 8, border: "1px solid #e0e0e0", color: "#9aa0a6", fontSize: 14, textAlign: "center" }}>
          {emptyConfigMsg}
        </div>
      ) : filtered.length === 0 ? (
        <div style={{ padding: 24, background: "white", borderRadius: 8, border: "1px solid #e0e0e0", color: "#9aa0a6", fontSize: 14, textAlign: "center" }}>
          No tasks tagged with "{selectedAbbr}".
        </div>
      ) : (
        <>
          {active.map((task) => (
            <SummaryTaskRow key={task.id} task={task} lists={lists} stakeholders={stakeholders} categories={categories}
              showListName
              onComplete={onComplete} onRank={onRank} onPriority={onPriority} onTimeline={onTimeline}
              onStakeholder={onStakeholder} onCategory={onCategory} onUpdateTask={onUpdateTask} />
          ))}
          {done.length > 0 && (
            <>
              <div style={{ fontSize: 12, color: "#5f6368", margin: "16px 0 8px" }}>Completed ({done.length})</div>
              {done.map((task) => (
                <SummaryTaskRow key={task.id} task={task} lists={lists} stakeholders={stakeholders} categories={categories}
                  showListName
                  onComplete={onComplete} onRank={onRank} onPriority={onPriority} onTimeline={onTimeline}
                  onStakeholder={onStakeholder} onCategory={onCategory} onUpdateTask={onUpdateTask} />
              ))}
            </>
          )}
        </>
      )}
    </div>
  );
}

// ── LookupManagerView (Manage Stakeholders [2 letters] & Categories [1 letter] with Drag-to-Reorder) ──
function LookupManagerView({ title, icon, singular, maxLen, items, onAdd, onUpdate, onDelete, onReorder }) {
  const [name, setName] = useState("");
  const [abbr, setAbbr] = useState("");
  const [error, setError] = useState("");
  const [draggingId, setDraggingId] = useState(null);
  const dragRef = useRef(null);

  const handleAdd = (e) => {
    e.preventDefault();
    setError("");
    const cleanName = name.trim();
    const cleanAbbr = abbr.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (!cleanName) {
      setError(`Please enter a ${singular.toLowerCase()} name.`);
      return;
    }
    if (cleanAbbr.length !== maxLen) {
      setError(`Abbreviation must be exactly ${maxLen} character${maxLen > 1 ? "s" : ""}.`);
      return;
    }
    if (items.some((i) => i.abbr.toUpperCase() === cleanAbbr)) {
      setError(`Abbreviation "${cleanAbbr}" is already in use.`);
      return;
    }
    onAdd({ id: uid(), name: cleanName, abbr: cleanAbbr });
    setName("");
    setAbbr("");
  };

  const handleDrop = (targetId) => {
    const sourceId = dragRef.current;
    setDraggingId(null);
    dragRef.current = null;
    if (!sourceId || sourceId === targetId) return;
    const fromIdx = items.findIndex((i) => i.id === sourceId);
    const toIdx = items.findIndex((i) => i.id === targetId);
    if (fromIdx < 0 || toIdx < 0) return;
    const next = [...items];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    onReorder(next);
  };

  return (
    <div style={{ padding: "20px 24px", maxWidth: 640 }}>
      <h2 style={{ margin: "0 0 4px", fontSize: 18, fontWeight: 600, color: "#202124" }}>{icon} {title}</h2>
      <p style={{ margin: "0 0 16px", fontSize: 13, color: "#5f6368" }}>
        Define {title.toLowerCase()} with {maxLen}-letter abbreviations. Drag rows using ⠿ to arrange display & sort order.
      </p>

      <form onSubmit={handleAdd} style={{ display: "flex", gap: 8, marginBottom: 12, background: "white", padding: 12, borderRadius: 8, border: "1px solid #e0e0e0" }}>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={`${singular} name (e.g. ${maxLen === 2 ? "Finance Team" : "Urgent"})`}
          style={{ flex: 1, padding: "8px 10px", border: "1.5px solid #dadce0", borderRadius: 6, fontSize: 13, outline: "none", fontFamily: "inherit" }}
        />
        <input
          value={abbr}
          maxLength={maxLen}
          onChange={(e) => setAbbr(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))}
          placeholder={`${maxLen} letter${maxLen > 1 ? "s" : ""}`}
          style={{ width: 84, padding: "8px 10px", border: "1.5px solid #dadce0", borderRadius: 6, fontSize: 13, fontWeight: 700, textAlign: "center", outline: "none", fontFamily: "inherit", textTransform: "uppercase" }}
        />
        <button
          type="submit"
          style={{ background: "#1a73e8", color: "white", border: "none", borderRadius: 6, padding: "8px 16px", fontSize: 13, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}
        >
          Add
        </button>
      </form>

      {error && (
        <div style={{ background: "#fce8e6", color: "#c5221f", borderRadius: 6, padding: "8px 12px", fontSize: 12, marginBottom: 12 }}>
          {error}
        </div>
      )}

      {items.length === 0 ? (
        <div style={{ padding: 24, background: "white", borderRadius: 8, border: "1px solid #e0e0e0", color: "#9aa0a6", fontSize: 14, textAlign: "center" }}>
          No {title.toLowerCase()} added yet.
        </div>
      ) : (
        <div style={{ background: "white", borderRadius: 8, border: "1px solid #e0e0e0", overflow: "hidden" }}>
          {items.map((item) => (
            <div
              key={item.id}
              draggable
              onDragStart={() => { dragRef.current = item.id; setDraggingId(item.id); }}
              onDragEnd={() => { setDraggingId(null); dragRef.current = null; }}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => handleDrop(item.id)}
              style={{
                display: "flex", alignItems: "center", gap: 10, padding: "10px 12px",
                borderBottom: "1px solid #f1f3f4",
                background: draggingId === item.id ? "#e8f0fe" : "white",
                cursor: "grab",
              }}
            >
              <span style={{ color: "#bdbdbd", fontSize: 14, flexShrink: 0 }}>⠿</span>
              <span style={{
                minWidth: 34, textAlign: "center", fontWeight: 700, fontSize: 12,
                padding: "2px 6px", borderRadius: 4,
                background: maxLen === 2 ? STAKEHOLDER_THEME.activeBg : CATEGORY_THEME.activeBg,
                color: maxLen === 2 ? STAKEHOLDER_THEME.activeText : CATEGORY_THEME.activeText,
                border: `1.5px solid ${maxLen === 2 ? STAKEHOLDER_THEME.activeBorder : CATEGORY_THEME.activeBorder}`,
              }}>
                {item.abbr}
              </span>
              <InlineText
                value={item.name}
                onSave={(newName) => onUpdate(item.id, { name: newName })}
                textStyle={{ color: "#202124", fontWeight: 500 }}
              />
              <button
                onClick={() => onDelete(item.id)}
                title={`Delete ${singular.toLowerCase()}`}
                style={{ background: "none", border: "none", cursor: "pointer", color: "#bdbdbd", fontSize: 18, padding: "0 4px", lineHeight: 1 }}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ── NavItem ───────────────────────────────────────────────────────────────────
function NavItem({ label, icon, count, active, onClick }) {
  return (
    <div onClick={onClick} style={{ display: "flex", alignItems: "center", gap: 10, padding: "7px 12px", borderRadius: 24, cursor: "pointer", marginBottom: 2, background: active ? "#e8f0fe" : "transparent", color: active ? "#1a73e8" : "#202124", fontWeight: active ? 600 : 400, fontSize: 14, userSelect: "none" }}>
      {icon && <span style={{ color: "#9aa0a6", fontSize: 12 }}>{icon}</span>}
      <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{label}</span>
      {count != null && <span style={{ fontSize: 11, color: "#9aa0a6" }}>{count}</span>}
    </div>
  );
}

// ── TaskApp (shown after successful login) ────────────────────────────────────
function TaskApp({ user }) {
  const [data, setData] = useState(null);
  const [activeView, setActiveView] = useState("__summary__");
  const [syncStatus, setSyncStatus] = useState("connecting");
  const [ready, setReady] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);

  const saveTimer = useRef(null);
  const taskDragRef = useRef({});
  const [draggingTaskId, setDraggingTaskId] = useState(null);
  const listDragRef = useRef({});
  const [draggingListId, setDraggingListId] = useState(null);

  useEffect(() => {
    const unsub = onValue(DATA_REF, (snapshot) => {
      const val = snapshot.val();
      if (val) {
        setData(val);
      } else {
        const defaults = makeDefault();
        setData(defaults);
        set(DATA_REF, defaults);
      }
      setReady(true);
      setSyncStatus("synced");
    }, (error) => {
      console.error("Firebase error", error);
      setSyncStatus("error");
      setData(makeDefault());
      setReady(true);
    });
    return () => unsub();
  }, []);

  const persist = useCallback((d) => {
    clearTimeout(saveTimer.current);
    setSyncStatus("saving");
    saveTimer.current = setTimeout(async () => {
      await saveData(d);
      setSyncStatus("synced");
    }, 400);
  }, []);

  const update = useCallback((fn) => {
    setData((prev) => {
      const next = fn(prev);
      persist(next);
      return next;
    });
  }, [persist]);

  if (!ready) return (
    <div style={{ display: "flex", height: "100vh", alignItems: "center", justifyContent: "center", fontFamily: "Google Sans, Roboto, sans-serif", color: "#5f6368", flexDirection: "column", gap: 12 }}>
      <div style={{ fontSize: 28 }}>✓</div>
      <div style={{ fontSize: 15 }}>Loading your tasks…</div>
    </div>
  );

  // Firebase drops empty arrays, so guard against missing fields
  const lists = data.lists ?? [];
  const tasks = data.tasks ?? [];
  const listOrder = data.listOrder ?? [];
  const stakeholders = data.stakeholders ?? [];
  const categories = data.categories ?? [];
  const orderedLists = listOrder.map((id) => lists.find((l) => l.id === id)).filter(Boolean);

  // List actions
  const addList = () => {
    const id = uid();
    update((d) => ({
      ...d,
      lists: [...(d.lists ?? []), { id, title: "New List", sort: "manual" }],
      listOrder: [...(d.listOrder ?? []), id],
    }));
    setActiveView(id);
  };
  const deleteList = (listId) => {
    update((d) => {
      const removedIds = (d.tasks ?? []).filter((t) => t.listId === listId).map((t) => t.id);
      let ts = [...(d.tasks ?? [])];
      removedIds.forEach((tid) => { ts = clearAndCompactRank(ts, tid); });
      return {
        ...d,
        lists: (d.lists ?? []).filter((l) => l.id !== listId),
        tasks: ts.filter((t) => t.listId !== listId),
        listOrder: (d.listOrder ?? []).filter((id) => id !== listId),
      };
    });
    if (activeView === listId) setActiveView("__summary__");
  };
  const renameList = (listId, title) => update((d) => ({ ...d, lists: (d.lists ?? []).map((l) => (l.id === listId ? { ...l, title } : l)) }));
  const sortList = (listId, sort) => update((d) => ({ ...d, lists: (d.lists ?? []).map((l) => (l.id === listId ? { ...l, sort } : l)) }));

  // Task actions
  const addTask = (listId, { text, priority, timeline = null, stakeholder = null, category = null }) =>
    update((d) => ({
      ...d,
      tasks: [
        ...(d.tasks ?? []),
        { id: uid(), listId, text, priority, rank: null, timeline, stakeholder, category, completed: false },
      ],
    }));
  const updateTask = (taskId, patch) => update((d) => ({ ...d, tasks: (d.tasks ?? []).map((t) => (t.id === taskId ? { ...t, ...patch } : t)) }));
  const deleteTask = (taskId) => update((d) => ({ ...d, tasks: clearAndCompactRank(d.tasks ?? [], taskId).filter((t) => t.id !== taskId) }));
  const completeTask = (taskId) => update((d) => {
    const task = (d.tasks ?? []).find((t) => t.id === taskId);
    if (!task) return d;
    if (!task.completed) {
      const ts = clearAndCompactRank(d.tasks ?? [], taskId).map((t) => (t.id === taskId ? { ...t, completed: true } : t));
      return { ...d, tasks: ts };
    }
    return { ...d, tasks: (d.tasks ?? []).map((t) => (t.id === taskId ? { ...t, completed: false } : t)) };
  });
  const changeRank = (taskId, r) => update((d) => ({ ...d, tasks: applySmartRank(d.tasks ?? [], taskId, r) }));
  const changePriority = (taskId, p) => update((d) => ({ ...d, tasks: (d.tasks ?? []).map((t) => (t.id === taskId ? { ...t, priority: p } : t)) }));
  const changeTimeline = (taskId, v) => update((d) => ({
    ...d,
    tasks: (d.tasks ?? []).map((t) => (t.id === taskId ? { ...t, timeline: v ?? null, today: null } : t)),
  }));
  const changeStakeholder = (taskId, s) => update((d) => ({
    ...d,
    tasks: (d.tasks ?? []).map((t) => (t.id === taskId ? { ...t, stakeholder: s ?? null } : t)),
  }));
  const changeCategory = (taskId, c) => update((d) => ({
    ...d,
    tasks: (d.tasks ?? []).map((t) => (t.id === taskId ? { ...t, category: c ?? null } : t)),
  }));

  // Stakeholder actions
  const addStakeholder = (item) => update((d) => ({ ...d, stakeholders: [...(d.stakeholders ?? []), item] }));
  const updateStakeholder = (id, patch) => update((d) => ({
    ...d,
    stakeholders: (d.stakeholders ?? []).map((s) => (s.id === id ? { ...s, ...patch } : s)),
  }));
  const deleteStakeholder = (id) => update((d) => {
    const target = (d.stakeholders ?? []).find((s) => s.id === id);
    return {
      ...d,
      stakeholders: (d.stakeholders ?? []).filter((s) => s.id !== id),
      tasks: target
        ? (d.tasks ?? []).map((t) => (t.stakeholder === target.abbr ? { ...t, stakeholder: null } : t))
        : (d.tasks ?? []),
    };
  });
  const reorderStakeholders = (next) => update((d) => ({ ...d, stakeholders: next }));

  // Category actions
  const addCategory = (item) => update((d) => ({ ...d, categories: [...(d.categories ?? []), item] }));
  const updateCategory = (id, patch) => update((d) => ({
    ...d,
    categories: (d.categories ?? []).map((c) => (c.id === id ? { ...c, ...patch } : c)),
  }));
  const deleteCategory = (id) => update((d) => {
    const target = (d.categories ?? []).find((c) => c.id === id);
    return {
      ...d,
      categories: (d.categories ?? []).filter((c) => c.id !== id),
      tasks: target
        ? (d.tasks ?? []).map((t) => (t.category === target.abbr ? { ...t, category: null } : t))
        : (d.tasks ?? []),
    };
  });
  const reorderCategories = (next) => update((d) => ({ ...d, categories: next }));

  // Drag & Drop handlers
  const onTaskDragStart = (taskId) => { taskDragRef.current = { taskId }; setDraggingTaskId(taskId); };
  const onTaskDragEnd = () => { setDraggingTaskId(null); taskDragRef.current = {}; };
  const onTaskDragOver = (overTaskId, toListId) => { taskDragRef.current.overTaskId = overTaskId; taskDragRef.current.toListId = toListId; };
  const onTaskDrop = (overTaskId, toListId) => {
    const { taskId } = taskDragRef.current;
    if (!taskId || taskId === overTaskId) { onTaskDragEnd(); return; }
    update((d) => {
      let ts = [...(d.tasks ?? [])];
      const fi = ts.findIndex((t) => t.id === taskId);
      const ti = ts.findIndex((t) => t.id === overTaskId);
      if (fi < 0 || ti < 0) return d;
      const [moved] = ts.splice(fi, 1);
      moved.listId = toListId;
      ts.splice(ti, 0, moved);
      return { ...d, tasks: ts };
    });
    onTaskDragEnd();
  };

  const onListDragStart = (listId) => { listDragRef.current = { listId }; setDraggingListId(listId); };
  const onListDragEnd = () => { setDraggingListId(null); listDragRef.current = {}; };
  const onListDragOver = (overListId) => { listDragRef.current.overListId = overListId; };
  const onListDrop = (toListId) => {
    const { listId } = listDragRef.current;
    if (!listId || listId === toListId) { onListDragEnd(); return; }
    update((d) => {
      const order = [...(d.listOrder ?? [])];
      const fi = order.indexOf(listId), ti = order.indexOf(toListId);
      if (fi < 0 || ti < 0) return d;
      order.splice(fi, 1);
      order.splice(ti, 0, listId);
      return { ...d, listOrder: order };
    });
    onListDragEnd();
  };

  const timelineCount = tasks.filter((t) => getTimeline(t) != null && !t.completed).length;
  const visibleLists = activeView === "__all__" ? orderedLists : orderedLists.filter((l) => l.id === activeView);

  const sharedTaskHandlers = {
    stakeholders,
    categories,
    onUpdateTask: updateTask,
    onDeleteTask: deleteTask,
    onCompleteTask: completeTask,
    onRank: changeRank,
    onPriority: changePriority,
    onTimeline: changeTimeline,
    onStakeholder: changeStakeholder,
    onCategory: changeCategory,
  };

  const sharedBoardProps = {
    ...sharedTaskHandlers,
    onTaskDragStart, onTaskDragEnd, onTaskDragOver, onTaskDrop,
    onListDragStart, onListDragEnd, onListDragOver, onListDrop, draggingTaskId,
  };

  const getHeaderTitle = () => {
    switch (activeView) {
      case "__timeline__": return "📅 Timeline";
      case "__summary__": return "⭐ Focus Summary";
      case "__priority__": return "🎯 Priority Summary";
      case "__by_stakeholder__": return "👤 By Stakeholder";
      case "__by_category__": return "📂 By Category";
      case "__all__": return "⊞ Board View";
      case "__stakeholders__": return "👥 Stakeholders";
      case "__categories__": return "🏷️ Categories";
      default: return orderedLists.find((l) => l.id === activeView)?.title ?? "Tasks";
    }
  };

  return (
    <div style={{ display: "flex", height: "100vh", fontFamily: "'Google Sans', Roboto, Arial, sans-serif", background: "#f8f9fa", overflow: "hidden" }}>

      {/* Collapsible Sidebar */}
      <aside style={{ width: sidebarOpen ? 230 : 0, minWidth: sidebarOpen ? 230 : 0, background: "white", borderRight: sidebarOpen ? "1px solid #e0e0e0" : "none", display: "flex", flexDirection: "column", overflow: "hidden", flexShrink: 0, transition: "width 0.25s ease, min-width 0.25s ease" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "14px 14px 10px", minWidth: 230 }}>
          <span style={{ fontSize: 22 }}>✓</span>
          <span style={{ fontSize: 16, fontWeight: 600, color: "#202124", flex: 1 }}>Tasks</span>
          <SyncDot status={syncStatus} />
        </div>
        <nav style={{ flex: 1, overflowY: "auto", padding: "0 8px", minWidth: 230 }}>
          <NavItem label="📅 Timeline" count={timelineCount} active={activeView === "__timeline__"} onClick={() => setActiveView("__timeline__")} />
          <NavItem label="⭐ Focus Summary" active={activeView === "__summary__"} onClick={() => setActiveView("__summary__")} />
          <NavItem label="🎯 Priority Summary" active={activeView === "__priority__"} onClick={() => setActiveView("__priority__")} />
          <NavItem label="👤 By Stakeholder" active={activeView === "__by_stakeholder__"} onClick={() => setActiveView("__by_stakeholder__")} />
          <NavItem label="📂 By Category" active={activeView === "__by_category__"} onClick={() => setActiveView("__by_category__")} />
          <NavItem label="⊞ Board View" active={activeView === "__all__"} onClick={() => setActiveView("__all__")} />
          <NavItem label="👥 Stakeholders" count={stakeholders.length} active={activeView === "__stakeholders__"} onClick={() => setActiveView("__stakeholders__")} />
          <NavItem label="🏷️ Categories" count={categories.length} active={activeView === "__categories__"} onClick={() => setActiveView("__categories__")} />

          <div style={{ borderTop: "1px solid #f1f3f4", margin: "6px 0" }} />
          <div style={{ fontSize: 11, color: "#9aa0a6", padding: "0 12px 4px", textTransform: "uppercase", letterSpacing: "0.06em" }}>My Lists</div>
          {orderedLists.map((list) => (
            <NavItem key={list.id} label={list.title} icon="☰"
              count={tasks.filter((t) => t.listId === list.id && !t.completed).length}
              active={activeView === list.id} onClick={() => setActiveView(list.id)} />
          ))}
        </nav>
        <div style={{ padding: "8px 10px", borderTop: "1px solid #f1f3f4", minWidth: 230 }}>
          <button onClick={addList} style={{ width: "100%", padding: "7px 10px", borderRadius: 24, border: "none", background: "transparent", cursor: "pointer", textAlign: "left", fontSize: 14, color: "#1a73e8", display: "flex", alignItems: "center", gap: 8, fontFamily: "inherit" }}>
            <span style={{ fontSize: 18, lineHeight: 1 }}>+</span> New list
          </button>
        </div>
      </aside>

      {/* Main */}
      <div style={{ flex: 1, overflow: "hidden", display: "flex", flexDirection: "column", minWidth: 0 }}>

        {/* Top bar */}
        <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 12px", background: "white", borderBottom: "1px solid #e0e0e0", flexShrink: 0 }}>
          <button onClick={() => setSidebarOpen((o) => !o)}
            style={{ background: "none", border: "none", cursor: "pointer", padding: "4px 6px", borderRadius: 6, display: "flex", flexDirection: "column", gap: 3, alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
            <span style={{ display: "block", width: 18, height: 2, background: "#5f6368", borderRadius: 2 }} />
            <span style={{ display: "block", width: 18, height: 2, background: "#5f6368", borderRadius: 2 }} />
            <span style={{ display: "block", width: 18, height: 2, background: "#5f6368", borderRadius: 2 }} />
          </button>
          <span style={{ fontSize: 15, fontWeight: 600, color: "#202124", flex: 1 }}>
            {getHeaderTitle()}
          </span>
          {!sidebarOpen && <SyncDot status={syncStatus} />}
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
            <span style={{ fontSize: 12, color: "#5f6368", maxWidth: 140, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{user.email}</span>
            <button onClick={() => signOut(auth)}
              style={{ fontSize: 12, color: "#5f6368", background: "none", border: "1px solid #dadce0", borderRadius: 6, padding: "4px 10px", cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap" }}>
              Sign out
            </button>
          </div>
        </div>

        <main style={{ flex: 1, overflow: "hidden", display: "flex", flexDirection: "column" }}>
          {activeView === "__timeline__" ? (
            <div style={{ flex: 1, overflowY: "auto" }}>
              <TimelineView allTasks={tasks} lists={lists} onComplete={completeTask} {...sharedTaskHandlers} />
            </div>
          ) : activeView === "__summary__" ? (
            <div style={{ flex: 1, overflowY: "auto" }}>
              <SummaryView allTasks={tasks} onComplete={completeTask} {...sharedTaskHandlers} />
            </div>
          ) : activeView === "__priority__" ? (
            <div style={{ flex: 1, overflowY: "auto" }}>
              <PrioritySummaryView allTasks={tasks} onComplete={completeTask} {...sharedTaskHandlers} />
            </div>
          ) : activeView === "__by_stakeholder__" ? (
            <div style={{ flex: 1, overflowY: "auto" }}>
              <TagFilteredView
                title="Tasks by Stakeholder"
                icon="👤"
                items={stakeholders}
                fieldKey="stakeholder"
                emptyConfigMsg="Add stakeholders in the Stakeholders tab first."
                allTasks={tasks}
                lists={lists}
                onComplete={completeTask}
                {...sharedTaskHandlers}
              />
            </div>
          ) : activeView === "__by_category__" ? (
            <div style={{ flex: 1, overflowY: "auto" }}>
              <TagFilteredView
                title="Tasks by Category"
                icon="📂"
                items={categories}
                fieldKey="category"
                emptyConfigMsg="Add categories in the Categories tab first."
                allTasks={tasks}
                lists={lists}
                onComplete={completeTask}
                {...sharedTaskHandlers}
              />
            </div>
          ) : activeView === "__stakeholders__" ? (
            <div style={{ flex: 1, overflowY: "auto" }}>
              <LookupManagerView
                title="Stakeholders"
                icon="👥"
                singular="Stakeholder"
                maxLen={2}
                items={stakeholders}
                onAdd={addStakeholder}
                onUpdate={updateStakeholder}
                onDelete={deleteStakeholder}
                onReorder={reorderStakeholders}
              />
            </div>
          ) : activeView === "__categories__" ? (
            <div style={{ flex: 1, overflowY: "auto" }}>
              <LookupManagerView
                title="Categories"
                icon="🏷️"
                singular="Category"
                maxLen={1}
                items={categories}
                onAdd={addCategory}
                onUpdate={updateCategory}
                onDelete={deleteCategory}
                onReorder={reorderCategories}
              />
            </div>
          ) : (
            <div style={{ flex: 1, overflowX: "auto", overflowY: "hidden", padding: 16, display: "flex", gap: 14, alignItems: "flex-start" }}>
              {visibleLists.map((list) => (
                <ListCard key={list.id} list={list} tasks={tasks.filter((t) => t.listId === list.id)}
                  isListDragging={draggingListId === list.id}
                  onAddTask={addTask} onDeleteList={deleteList} onRenameList={renameList} onSortChange={sortList}
                  {...sharedBoardProps} />
              ))}
              <button onClick={addList} style={{ flexShrink: 0, height: 48, padding: "0 18px", border: "2px dashed #dadce0", borderRadius: 8, background: "transparent", color: "#5f6368", cursor: "pointer", fontSize: 13, fontFamily: "inherit", display: "flex", alignItems: "center", gap: 6, whiteSpace: "nowrap", alignSelf: "flex-start" }}>
                + New list
              </button>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

// ── Root — Auth Gate ──────────────────────────────────────────────────────────
export default function App() {
  const [user, setUser] = useState(undefined);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => setUser(u ?? null));
    return () => unsub();
  }, []);

  if (user === undefined) return (
    <div style={{ display: "flex", height: "100vh", alignItems: "center", justifyContent: "center", fontFamily: "Google Sans, Roboto, sans-serif", color: "#5f6368", flexDirection: "column", gap: 12 }}>
      <div style={{ fontSize: 28 }}>✓</div>
      <div style={{ fontSize: 15 }}>Loading…</div>
    </div>
  );

  return user ? <TaskApp user={user} /> : <LoginScreen />;
}
