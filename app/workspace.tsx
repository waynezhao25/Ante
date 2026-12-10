"use client";

import Brand from "./components/brand";
import { useRouter } from "next/navigation";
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
  Upload,
  X,
} from "lucide-react";

import {
  Avatar,
  StatusBadge,
  Modal,

} from "./components/workspace-ui";
import {
  type Pact,
  dayKey,
  dateLabel,
  type Proof,
  type Status,
  type View,
} from "./lib/proofs";

import { saveProof, saveReview } from "./pacts/actions";

const checkInStatuses: Status[] = ["pending", "approved", "rejected"];
const checkInDateFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  month: "short",
  day: "numeric",
});

export default function Workspace({
  pacts,
  proofs,
  checkInDay,
}: {
  pacts: Pact[];
  proofs: Proof[];
  checkInDay: string;
}) {
  const router = useRouter();
  const [pactId, setPactId] = useState("");
  const activePact = pacts.find(p => p.id === pactId);
  const [saving, setSaving] = useState(false);
  const [view, setView] = useState<View>("overview");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [modal, setModal] = useState<"submit" | "help" | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [image, setImage] = useState<string | undefined>();
  const [readingFile, setReadingFile] = useState(false);
  const fileReader = useRef<FileReader | null>(null);
  const [observedDay, setObservedDay] = useState(checkInDay);

  useEffect(() => () => fileReader.current?.abort(), []);

  useEffect(() => {
    let lastRefresh = -Infinity;
    function updateDay(returning = false) {
      if (document.hidden) return;
      const day = dayKey(new Date());
      setObservedDay(day);
      const now = performance.now();
      if ((returning || day > checkInDay) && now - lastRefresh >= 1000) {
        lastRefresh = now;
        router.refresh();
      }
    }

    const onReturn = () => updateDay(true);
    updateDay();
    const timer = window.setInterval(updateDay, 30000);
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("focus", onReturn);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("focus", onReturn);
    };
  }, [checkInDay, router]);

  const snapshotIsPast = observedDay > checkInDay;
  const checkInDate = checkInDateFormatter.format(new Date(checkInDay));

  const normalizedQuery = query.trim().toLowerCase();
  const reviewQueue = proofs.filter(
    (p) => !p.mine && p.status === "pending",
  );
  const currentProof = proofs.find((p) => p.id === selected);
  const filtered = proofs
    .filter(
      (p) =>
        (view !== "reviews" ||
          (!p.mine && p.status === "pending")) &&
        (filter === "all" ||
          (filter === "mine" ? p.mine : p.status === filter)) &&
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
  async function persist(operation: () => Promise<string | null>, message: string) {
    if (saving) return;
    setSaving(true);
    try {
      const failure = await operation();
      if (failure) setError(failure);
      else {
        closeModal();
        setNotice(message);
      }
    } catch {
      setError("Could not confirm the save. Refresh your workspace to check.");
    } finally {
      setSaving(false);
    }
  }
  function submitProof(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void persist(() => saveProof(pactId, data), "Proof saved and ready for peer review.");
  }
  function reviewProof(status: "approved" | "rejected") {
    if (currentProof) void persist(() => saveReview(currentProof.id, status, reason), "Review saved.");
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
            <Avatar name="You" />
            <div>
              <strong>You</strong>
              <small>Personal workspace</small>
            </div>
          </div>
        </div>
      </aside>

      <div className="main-shell">
        <header className="topbar">
          <div className="topbar-right">
            <a href="/">Manage pacts and invitations</a>
            <button
              className="icon-button mobile-help"
              aria-label="How it works"
              onClick={() => setModal("help")}
            >
              <CircleHelp size={18} />
            </button>
            <Avatar name="You" small />
          </div>
        </header>
        <main id="workspace-content" tabIndex={-1}>
          <div className="page-heading">
            <h1>
              {view === "overview"
                ? "My pacts"
                : view === "history" ? "Submission history" : "Peer review"}
            </h1>
            <a className="button primary" href="/?flow=create"><Plus size={18} /> Create a pact</a>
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
            <section className="pact-list" aria-label="Habit pacts">
              {pacts.length === 0 && <p>Create a pact or <a href="/?flow=join">join one with a friend</a> to start checking in.</p>}
              {pacts.map((pact) => {
                const mine = pact.checkIns.find((member) => member.mine);
                const count = mine ? mine.pending + mine.approved + mine.rejected : 0;
                return (
                  <article className="pact-row" key={pact.id}>
                    <div>
                      <h2>{pact.name}</h2>
                      <div className="pact-progress">
                        <span>
                          {pact.frequency} · {count} submitted {snapshotIsPast ? `on ${checkInDate}` : "today"}
                        </span>
                      </div>
                    </div>
                    <button className="button secondary"
                      aria-label={`Submit proof for ${pact.name}`} onClick={() => openSubmission(pact.id)}>
                      <Plus size={16} /> Submit proof
                    </button>
                    <div className="pact-check-ins">
                      <h3>{snapshotIsPast ? `Check-ins for ${checkInDate}` : "Today’s check-ins"}</h3>
                      <ul className="pact-check-in-list" role="list">
                        {pact.checkIns.map((member) => {
                          const statuses = checkInStatuses.filter((status) => member[status] > 0);
                          return (
                            <li key={member.memberId}>
                              <strong>{member.label}</strong>
                              {statuses.length ? (
                                <div className="pact-check-in-statuses">
                                  {statuses.map((status) => (
                                    <StatusBadge key={status} status={status} count={member[status]} />
                                  ))}
                                </div>
                              ) : <span className="muted">No check-in yet</span>}
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  </article>
                );
              })}
              {pacts.length > 0 && <p className="pact-cutoff">Daily activity shown in Pacific time</p>}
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
              <div className="proof-list" aria-live="polite">
                {filtered.length === 0 ? (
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
                                {pacts.find((p) => p.id === proof.pactId)?.name}{proof.difficulty && ` · ${proof.difficulty}`}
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
                              {proof.mine ? "You" : proof.author}
                            </strong>
                            <small>
                              {!snapshotIsPast && dayKey(proof.submittedAt) === checkInDay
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

      {modal === "submit" && activePact && (
        <Modal title={`Submit proof · ${activePact.name}`} close={closeModal}>
          <form onSubmit={submitProof}>
            {/leetcode/i.test(activePact.name) && (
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
              {/leetcode/i.test(activePact.name) ? "Problem name" : "Check-in title"}
              <input
                name="problem"
                required
                maxLength={120}
                placeholder={/leetcode/i.test(activePact.name) ? "e.g. 3Sum" : undefined}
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
              <span>JPEG, PNG or WebP · up to 1 MB </span>
              <input
                aria-label="Upload proof image"
                name="image"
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
              Members of this pact can see your proof in submission history.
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
                disabled={readingFile || saving}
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
              {pacts.find((p) => p.id === currentProof.pactId)?.name} {currentProof.number && `· #${currentProof.number} · ${currentProof.difficulty}`}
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
          {currentProof.review && (
            <div className="review-note">
              <strong>Peer feedback</strong>
              <p>{currentProof.review}</p>
            </div>
          )}
          {!currentProof.mine &&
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
                Your review updates the proof’s status
                immediately.
              </p>
              <div className="modal-actions">
                <button
                  className="button secondary"
                  disabled={saving} onClick={() => reviewProof("rejected")}
                >
                  Request revision
                </button>
                <button
                  className="button primary"
                  disabled={saving} onClick={() => reviewProof("approved")}
                >
                  <Check size={17} />
                  Approve proof
                </button>
              </div>
            </>
          ) : (
            <p className="form-note">
              {currentProof.mine
                ? "Your friends can review this proof. You can’t review your own submission."
                : "This review is saved in the submission history."}
            </p>
          )}
        </Modal>
      )}

      {modal === "help" && (
        <Modal title="How pacts work" close={closeModal}>
          <p>Create or join a pact, share your work, and review submissions from other members.</p>
          <button className="button primary full-width" onClick={closeModal}>
            Close
          </button>
        </Modal>
      )}
    </div>
  );
}
