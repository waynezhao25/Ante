"use client";

import Brand from "./components/brand";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  ArrowUpRight,
  CircleHelp,
  Check,
  CheckCheck,
  FileText,
  History,
  LayoutDashboard,
  Plus,
  Search,
  Sparkles,
  Upload,
  X,
} from "lucide-react";

import {
  Avatar,
  StatusBadge,
  Modal,

} from "./components/workspace-ui";
import {
  STORAGE_KEY,
  leetcode,
  type Pact,
  dayKey,
  dateLabel,
  seedProofs,
  isProof,
  type Proof,
  type View,
} from "./lib/proofs";

export default function Workspace() {
  const [proofs, setProofs] = useState<Proof[]>([]);
  const [pacts, setPacts] = useState<Pact[]>([leetcode]);
  const [pactId, setPactId] = useState(leetcode.id);
  const activePact = pacts.find((p) => p.id === pactId) ?? leetcode;
  const [ready, setReady] = useState(false);
  const [view, setView] = useState<View>("overview");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [modal, setModal] = useState<"submit" | "create" | "help" | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [image, setImage] = useState<string | undefined>();
  const [readingFile, setReadingFile] = useState(false);
  const fileReader = useRef<FileReader | null>(null);

  useEffect(() => () => fileReader.current?.abort(), []);
  const [today, setToday] = useState("");

  useEffect(() => {
    let initial = seedProofs();
    try {
      const workspace = localStorage.getItem("locked-in-workspace-v2");
      const saved = workspace ? null : localStorage.getItem(STORAGE_KEY);
      if (workspace) {
        const data = JSON.parse(workspace);
        if (Array.isArray(data.pacts) && data.pacts.every((p: Pact) =>
          p && typeof p.id === "string" && typeof p.name === "string" && Number.isInteger(p.target) && p.target > 0
        ) && data.pacts.some((p: Pact) => p.id === leetcode.id) &&
          Array.isArray(data.proofs) && data.proofs.every(isProof)) {
          setPacts(data.pacts);
          initial = data.proofs;
        }
      }
      if (saved) {
        const parsed: unknown = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.every(isProof)) initial = parsed;
      }
    } catch {
      setNotice(
        "Browser storage is unavailable. Changes will last for this visit.",
      );
    }
    setProofs(initial);
    setToday(dayKey(new Date()));
    setReady(true);
    const timer = window.setInterval(() => setToday(dayKey(new Date())), 30000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!ready) return;
    try {
      localStorage.setItem("locked-in-workspace-v2", JSON.stringify({ pacts, proofs }));
    } catch {
      setNotice(
        "Could not save in this browser. Your changes are available for this visit only.",
      );
    }
  }, [pacts, proofs, ready]);

  const normalizedQuery = query.trim().toLowerCase();
  const ownToday = proofs.filter(
    (p) => p.author === "Wayne" && dayKey(p.submittedAt) === today,
  );
  const reviewQueue = proofs.filter(
    (p) => p.author !== "Wayne" && p.status === "pending",
  );
  const currentProof = proofs.find((p) => p.id === selected);
  const filtered = proofs
    .filter(
      (p) =>
        (view !== "reviews" ||
          (p.author !== "Wayne" && p.status === "pending")) &&
        (filter === "all" ||
          (filter === "mine" ? p.author === "Wayne" : p.status === filter)) &&
        `${p.problem} ${p.number} ${p.author}`
          .toLowerCase()
          .includes(normalizedQuery),
    )
    .sort((a, b) => Date.parse(b.submittedAt) - Date.parse(a.submittedAt));

  function navigate(next: View) {
    setView(next);
    setQuery("");
    setFilter("all");
  }
  function closeModal() {
    fileReader.current?.abort();
    fileReader.current = null;
    setReadingFile(false);
    setModal(null);
    setSelected(null);
    setError("");
    setReason("");
    setImage(undefined);
  }
  function openSubmission(id: string) {
    setPactId(id);
    setError("");
    setImage(undefined);
    setModal("submit");
  }
  function submitProof(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const number = pactId === leetcode.id ? String(Number(data.get("number"))) : "";
    const problem = String(data.get("problem") || "").trim();
    const text = String(data.get("explanation") || "").trim();
    if (!problem || (!text && !image)) {
      setError("Add a title and an explanation or image of your work.");
      return;
    }
    if (number && proofs.some((p) => (p.pactId ?? leetcode.id) === pactId && p.author === "Wayne" && p.number === number)) {
      setError(
        "You already submitted this problem in this pact. Each problem counts once.",
      );
      return;
    }
    const proof: Proof = {
      id: crypto.randomUUID(),
      pactId,
      author: "Wayne",
      problem,
      number,
      text,
      difficulty: String(data.get("difficulty") ?? ""),
      submittedAt: new Date().toISOString(),
      status: "pending",
      ...(image ? { image } : {}),
    };
    setProofs((previous) => [proof, ...previous]);
    closeModal();
    setNotice("Proof saved. It’s in your submission history, awaiting review.");
  }
  function reviewProof(status: "approved" | "rejected") {
    if (!currentProof || currentProof.author === "Wayne") return;
    if (status === "rejected" && !reason.trim()) {
      setError("Add a reason so your friend knows what to improve.");
      return;
    }
    setProofs((previous) =>
      previous.map((p) =>
        p.id === currentProof.id
          ? {
              ...p,
              status,
              review: `Wayne: ${reason.trim() || "Approved"}`,
            }
          : p,
      ),
    );
    closeModal();
    setNotice(
      status === "approved"
        ? "Proof approved."
        : "Review saved with your feedback.",
    );
  }

  return (
    <div className="app-shell">
      <a href="#workspace-content" className="skip-link">
        Skip to content
      </a>
      <aside className="sidebar">
        <Brand />
        <div className="workspace-label">WORKSPACE</div>
        <nav aria-label="Main navigation">
          <button
            className={view === "overview" ? "nav-item active" : "nav-item"}
            onClick={() => navigate("overview")}
            aria-current={view === "overview" ? "page" : undefined}
          >
            <LayoutDashboard size={19} />
            My pacts
          </button>
          <button
            className={view === "history" ? "nav-item active" : "nav-item"}
            onClick={() => navigate("history")}
            aria-current={view === "history" ? "page" : undefined}
          >
            <History size={19} />
            Submission history
          </button>
          <button
            className={view === "reviews" ? "nav-item active" : "nav-item"}
            onClick={() => navigate("reviews")}
            aria-current={view === "reviews" ? "page" : undefined}
          >
            <CheckCheck size={19} />
            Review queue<span className="nav-count">{reviewQueue.length}</span>
          </button>
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-note">
            <button onClick={() => setModal("help")}>
              <CircleHelp size={16} /> How it works <ArrowUpRight size={14} />
            </button>
          </div>
          <div className="profile">
            <Avatar name="Wayne" />
            <div>
              <strong>Wayne</strong>
              <small>Personal workspace</small>
            </div>
            <span className="profile-online" aria-label="Demo profile" />
          </div>
        </div>
      </aside>

      <div className="main-shell">
        <header className="topbar">
          <div className="topbar-right">
            <span className="demo-badge">
              <span /> Local demo
            </span>
            <button
              className="icon-button mobile-help"
              aria-label="How it works"
              onClick={() => setModal("help")}
            >
              <CircleHelp size={18} />
            </button>
            <Avatar name="Wayne" small />
          </div>
        </header>
        <main id="workspace-content" tabIndex={-1}>
          <div className="page-heading">
            <h1>
              {view === "overview"
                ? "My pacts"
                : view === "history" ? "Submission history" : "Peer review"}
            </h1>
            <button
              className="button primary"
              onClick={() => setModal("create")}
              disabled={!ready}
            >
              <Plus size={18} />
              Add pact
            </button>
          </div>

          {notice && (
            <div className="notice" role="status">
              <Check size={17} />
              <span>{notice}</span>
              <button
                aria-label="Dismiss notification"
                onClick={() => setNotice("")}
              >
                <X size={16} />
              </button>
            </div>
          )}

          {view === "overview" ? (
            <section className="pact-list" aria-label="Habit pacts" aria-busy={!ready}>
              {pacts.map((pact) => {
                const count = ownToday.filter((proof) => (proof.pactId ?? leetcode.id) === pact.id).length;
                return (
                  <article className="pact-row" key={pact.id}>
                    <div>
                      <h2>{pact.name}</h2>
                      <div className="pact-progress">
                        <span className="tally" aria-hidden="true">
                          {Array.from({ length: Math.min(pact.target, 8) }, (_, index) => (
                            <i key={index} data-filled={ready && (index + 1) / Math.min(pact.target, 8) <= count / pact.target} />
                          ))}
                        </span>
                        <span>{ready ? count : "—"} of {pact.target} {pact.id === leetcode.id ? "problems" : pact.target === 1 ? "check-in" : "check-ins"} submitted today</span>
                      </div>
                    </div>
                    <button className="button secondary" disabled={!ready}
                      aria-label={`Submit proof for ${pact.name}`} onClick={() => openSubmission(pact.id)}>
                      <Plus size={16} /> Submit proof
                    </button>
                  </article>
                );
              })}
              <p className="pact-cutoff">Daily cutoff · Midnight Pacific</p>
            </section>
          ) : (
            <section className="submissions-panel">
              <div className="feed-toolbar">
                <div className="filter-tabs" aria-label="Filter submissions">
                  {[
                    { value: "all", label: "Everyone" },
                    ...(view !== "reviews"
                      ? [
                          { value: "mine", label: "My proofs" },
                          { value: "pending", label: "Pending" },
                        ]
                      : []),
                  ].map((tab) => (
                    <button
                      key={tab.value}
                      aria-pressed={filter === tab.value}
                      className={filter === tab.value ? "selected" : ""}
                      onClick={() => setFilter(tab.value)}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
                <label className="search-box">
                  <Search size={16} />
                  <input
                    aria-label="Search submissions"
                    placeholder="Search proofs…"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                </label>
              </div>
              <div className="feed-column-labels" aria-hidden="true">
                <span>SUBMISSION</span>
                <span>SHARED BY</span>
                <span>STATUS</span>
                <span />
              </div>
              <div className="proof-list" aria-live="polite" aria-busy={!ready}>
                {!ready ? (
                  <div className="empty-state">Loading your workspace…</div>
                ) : filtered.length === 0 ? (
                  <div className="empty-state">
                    <CheckCheck size={30} />
                    <h3>
                      {view === "reviews"
                        ? "No proofs awaiting review."
                        : "No submissions found."}
                    </h3>
                    <p>
                      {view === "reviews"
                        ? "New submissions from friends appear here."
                        : "Try another search or share your first proof."}
                    </p>
                  </div>
                ) : (
                  filtered.map((proof) => (
                      <button
                        key={proof.id}
                        className="proof-row"
                        onClick={() => {
                          setSelected(proof.id);
                          setError("");
                          setReason("");
                        }}
                      >
                        <div className="proof-title">
                          {proof.number && <span className="proof-number">
                            {proof.number.padStart(3, "0")}
                          </span>}
                          <div>
                            <h3>{proof.problem}</h3>
                            <span className="proof-subline">
                              <span
                                className={`difficulty ${proof.difficulty.toLowerCase()}`}
                              >
                                {pacts.find((p) => p.id === (proof.pactId ?? leetcode.id))?.name}{proof.difficulty && ` · ${proof.difficulty}`}
                              </span>
                              <span>·</span>
                              {proof.image
                                ? "Photo proof"
                                : "Written explanation"}
                            </span>
                          </div>
                        </div>
                        <div className="proof-author">
                          <Avatar name={proof.author} small />
                          <span>
                            <strong>
                              {proof.author === "Wayne" ? "You" : proof.author}
                            </strong>
                            <small>
                              {dayKey(proof.submittedAt) === today
                                ? "Today"
                                : dateLabel(proof.submittedAt).split(",")[0]}
                            </small>
                          </span>
                        </div>
                        <StatusBadge status={proof.status} />
                        <ArrowUpRight
                          className="row-arrow"
                          size={17}
                          aria-hidden="true"
                        />
                      </button>
                    ))
                )}
              </div>
            </section>

          )}
        </main>
      </div>

      {modal === "create" && (
        <Modal title="Add pact" close={closeModal}>
          <form onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            const name = String(data.get("name")).trim();
            if (!name || pacts.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
              setError("Enter a unique pact name.");
              return;
            }
            const pact = { id: crypto.randomUUID(), name, target: Number(data.get("target")) };
            setPacts((previous) => [...previous, pact]);
            navigate("overview");
            closeModal();
          }}>
            <label>Habit or pact name<input name="name" required maxLength={80} placeholder="e.g. Reading" /></label>
            <label>Check-ins per day<input name="target" type="number" required min={1} max={100} defaultValue={1} /></label>
            {error && <p role="alert" className="form-error">{error}</p>}
            <div className="modal-actions"><button className="button primary">Create pact</button></div>
          </form>
        </Modal>
      )}

      {modal === "submit" && (
        <Modal title={`Submit proof · ${activePact.name}`} close={closeModal}>
          <form onSubmit={submitProof}>
            {pactId === leetcode.id && (
            <div className="form-row">
              <label>
                Problem number
                <input
                  name="number"
                  type="number"
                  min="1"
                  max="99999"
                  required
                  placeholder="e.g. 15"
                />
              </label>
              <label>
                Difficulty
                <select name="difficulty">
                  <option>Easy</option>
                  <option>Medium</option>
                  <option>Hard</option>
                </select>
              </label>
            </div>)}
            <label>
              {pactId === leetcode.id ? "Problem name" : "Check-in title"}
              <input
                name="problem"
                required
                maxLength={120}
                placeholder={pactId === leetcode.id ? "e.g. 3Sum" : undefined}
              />
            </label>
            <label>
              Your explanation
              <textarea
                name="explanation"
                rows={5}
                maxLength={5000}
                placeholder="Describe what you did or attach a photo."
              />
            </label>
            <label className="upload-box">
              <Upload size={23} />
              <strong>
                {readingFile
                  ? "Reading your image…"
                  : image
                    ? "Image attached — choose another"
                    : "Add a screenshot or photo"}
              </strong>
              <span>JPEG, PNG or WebP · up to 1 MB for this demo</span>
              <input
                aria-label="Upload proof image"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(event) => {
                  fileReader.current?.abort();
                  fileReader.current = null;
                  setReadingFile(false);
                  const file = event.target.files?.[0];
                  setError("");
                  setImage(undefined);
                  if (!file) return;
                  if (
                    file.size > 1024 * 1024 ||
                    !["image/jpeg", "image/png", "image/webp"].includes(
                      file.type,
                    )
                  ) {
                    setError(
                      "Choose a JPEG, PNG or WebP image smaller than 1 MB.",
                    );
                    event.target.value = "";
                    return;
                  }
                  setReadingFile(true);
                  const reader = new FileReader();
                  fileReader.current = reader;
                  reader.onload = () => {
                    if (fileReader.current !== reader) return;
                    setImage(String(reader.result));
                    setReadingFile(false);
                  };
                  reader.onerror = () => {
                    if (fileReader.current !== reader) return;
                    setError("Could not read this image. Try another file.");
                    setReadingFile(false);
                  };
                  reader.readAsDataURL(file);
                }}
              />
            </label>
            {image && (
              <img
                className="proof-image"
                src={image}
                alt="Your attached proof"
              />
            )}
            <p className="form-note">
              Saved in this browser. Your proof will appear in submission history.
            </p>
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            <div className="modal-actions">
              <button
                type="button"
                className="button secondary"
                onClick={closeModal}
              >
                Cancel
              </button>
              <button
                className="button primary"
                type="submit"
                disabled={readingFile}
              >
                <Plus size={17} />
                Save proof
              </button>
            </div>
          </form>
        </Modal>
      )}

      {currentProof && (
        <Modal title={currentProof.problem} close={closeModal}>
          <div className="detail-meta">
            <span>
              {pacts.find((p) => p.id === (currentProof.pactId ?? leetcode.id))?.name} {currentProof.number && `· #${currentProof.number} · ${currentProof.difficulty}`}
            </span>
            <StatusBadge status={currentProof.status} />
          </div>
          <div className="detail-author">
            <Avatar name={currentProof.author} small />
            <div>
              <strong>{currentProof.author}</strong>
              <small>
                Submitted {dateLabel(currentProof.submittedAt)} · Pacific
              </small>
            </div>
          </div>
          <h3 className="detail-label">
            <FileText size={16} />
            The proof
          </h3>
          {currentProof.text && (
            <p className="proof-explanation">{currentProof.text}</p>
          )}
          {currentProof.image && (
            <img
              className="proof-image"
              src={currentProof.image}
              alt={`Proof for ${currentProof.problem}`}
            />
          )}
          <div className="analysis-box">
            <h3>
              <Sparkles size={16} />
              {currentProof.analysis ? "AI summary · sample" : "AI analysis"}
            </h3>
            <p>
              {currentProof.analysis ||
                "Not connected in this demo. Your proof is saved and available for peer review."}
            </p>
          </div>
          {currentProof.review && (
            <div className="review-note">
              <strong>Peer feedback</strong>
              <p>{currentProof.review}</p>
            </div>
          )}
          {currentProof.author !== "Wayne" &&
          currentProof.status === "pending" ? (
            <>
              <label>
                Review note{" "}
                <span className="muted">(required to request a revision)</span>
                <textarea
                  rows={3}
                  value={reason}
                  maxLength={1000}
                  onChange={(event) => setReason(event.target.value)}
                  placeholder="What went well? What could be clearer?"
                />
              </label>
              {error && (
                <p className="form-error" role="alert">
                  {error}
                </p>
              )}
              <p className="form-note">
                In this demo, your review updates the proof’s status
                immediately.
              </p>
              <div className="modal-actions">
                <button
                  className="button secondary"
                  onClick={() => reviewProof("rejected")}
                >
                  Request revision
                </button>
                <button
                  className="button primary"
                  onClick={() => reviewProof("approved")}
                >
                  <Check size={17} />
                  Approve proof
                </button>
              </div>
            </>
          ) : (
            <p className="form-note">
              {currentProof.author === "Wayne"
                ? "Your friends can review this proof. You can’t review your own submission."
                : "This review is saved in the submission history."}
            </p>
          )}
        </Modal>
      )}

      {modal === "help" && (
        <Modal title="How pacts work" close={closeModal}>
          <p>Add a habit and choose a daily target. Submit proof before midnight Pacific. Friends can review submissions after the cutoff.</p>
          <p className="form-note">
            This is a local frontend prototype with sample friends and AI
            summaries. Accounts, shared storage and live AI are not connected.
          </p>
          <button className="button primary full-width" onClick={closeModal}>
            Close
          </button>
        </Modal>
      )}
    </div>
  );
}
