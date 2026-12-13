"use client";

import Brand from "./components/brand";
import ProofCapture from "./components/proof-capture";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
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
  X,
} from "lucide-react";

import {
  Avatar,
  StatusBadge,
  Modal,

} from "./components/workspace-ui";
import {
  type Pact,
  type MemberCheckIn,
  dayKey,
  dateLabel,
  type Proof,
  type Status,
  type View,
  TIMEZONE,
} from "./lib/proofs";

import type { ProfileIdentity } from "./lib/profiles";
import { postProof } from "./profile/posts/actions";
import { saveClarification, saveReview } from "./pacts/actions";

const checkInStatuses: Status[] = ["pending", "approved", "rejected"];
const checkInDateFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  month: "short",
  day: "numeric",
});
const dayLabels: Record<NonNullable<MemberCheckIn["dayStatus"]>, string> = {
  open: "Open",
  pending: "Pending",
  completed: "Completed",
  missed: "Missed",
  not_completed: "Not completed",
  unverified: "Unverified",
  off_schedule: "Off schedule",
};
const assessmentLabels: Record<NonNullable<Proof["assessment"]>, string> = {
  pending: "AI check pending",
  passed: "AI check passed",
  flagged: "AI check flagged",
  unavailable: "AI check unavailable",
};
const assessmentDescriptions: Record<NonNullable<Proof["assessment"]>, string> = {
  pending: "An AI result has yet to come back.",
  passed: "The AI check found clear evidence for the pact activity.",
  flagged: "The AI check found evidence that needs a closer look from a pact member.",
  unavailable: "The AI check could not provide a result. A pact member can verify eligible proof.",
};

function zoneLabel(timeZone = TIMEZONE) {
  return timeZone === TIMEZONE ? "Pacific time" : timeZone.replaceAll("_", " ");
}

function submittedLabel(date: string, timeZone = TIMEZONE) {
  return timeZone === TIMEZONE ? dateLabel(date) : new Intl.DateTimeFormat("en-US", {
    timeZone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
  }).format(new Date(date));
}

function ProofStatus({ proof }: { proof: Proof }) {
  let label: string | undefined;
  if (proof.approvalSource === "ai") label = "AI approved";
  else if (proof.approvalSource === "peer") label = "Peer approved";
  else if (proof.assessment && proof.status === "rejected") label = "Rejected";
  else if (proof.status === "pending" && proof.assessment) {
    label = proof.assessment === "flagged" && !proof.clarification ? "Needs review" : "Pending";
  }
  return label ? <span className={`badge ${proof.status}`}>{label}</span> : <StatusBadge status={proof.status} />;
}

export default function Workspace({
  pacts,
  proofs,
  checkInDay,
  profile,
  proofChecksEnabled = false,
  directUploads = false,
  initialView = "overview",
}: {
  pacts: Pact[];
  proofs: Proof[];
  checkInDay: string;
  profile?: ProfileIdentity | null;
  proofChecksEnabled?: boolean;
  directUploads?: boolean;
  initialView?: View;
}) {
  const router = useRouter();
  const [pactId, setPactId] = useState("");
  const activePact = pacts.find(p => p.id === pactId);
  const [saving, setSaving] = useState(false);
  const [view, setView] = useState<View>(initialView);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [modal, setModal] = useState<"submit" | "help" | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [clarification, setClarification] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [observedDays, setObservedDays] = useState<Record<string, string>>({});
  const waitingForCheck = proofChecksEnabled && proofs.some((proof) =>
    proof.mine && proof.status === "pending" && proof.assessment === "pending",
  );

  useEffect(() => {
    let lastRefresh = -Infinity;
    const dates = new Map([[TIMEZONE, checkInDay]]);
    for (const pact of pacts) if (pact.today) dates.set(pact.timeZone ?? TIMEZONE, pact.today);
    function updateDay(refresh = false) {
      if (document.hidden) return;
      const date = new Date();
      const days = Object.fromEntries(Array.from(dates.keys(), (timeZone) => [timeZone, dayKey(date, timeZone)]));
      setObservedDays((previous) => Object.keys(days).length === Object.keys(previous).length &&
        Object.keys(days).every((timeZone) => previous[timeZone] === days[timeZone]) ? previous : days);
      const now = performance.now();
      if ((refresh || Array.from(dates).some(([timeZone, day]) => days[timeZone] > day)) && now - lastRefresh >= 1000) {
        lastRefresh = now;
        router.refresh();
      }
    }

    const onReturn = () => updateDay(true);
    updateDay();
    const timer = window.setInterval(() => updateDay(waitingForCheck), waitingForCheck ? 5000 : 30000);
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("focus", onReturn);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("focus", onReturn);
    };
  }, [checkInDay, pacts, router, waitingForCheck]);

  const normalizedQuery = query.trim().toLowerCase();
  const reviewQueue = proofs.filter((p) => p.canReview);
  const currentProof = proofs.find((p) => p.id === selected);
  const currentPact = pacts.find((p) => p.id === currentProof?.pactId);
  const filtered = proofs
    .filter(
      (p) =>
        (view !== "reviews" || p.canReview) &&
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
    setModal(null);
    setSelected(null);
    setError("");
    setReason("");
    setClarification("");
  }
  function openSubmission(id: string) {
    setPactId(id);
    setError("");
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
  function reviewProof(status: "approved" | "rejected") {
    if (currentProof?.canReview) void persist(() => saveReview(currentProof.id, status, reason), "Review saved.");
  }
  function clarifyProof(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (currentProof?.canClarify) void persist(() => saveClarification(currentProof.id, clarification), "Clarification saved. Your proof is ready for another review.");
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
          <a className="profile profile-shortcut" href="/profile">
            <Avatar name={profile?.username ?? "You"} photo={profile?.photo} />
            <div>
              <strong>{profile ? `@${profile.username}` : "My profile"}</strong>
              <small>{profile ? "Edit profile" : "Set up your profile"}</small>
            </div>
          </a>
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
            <a className="topbar-profile-link" href="/profile" aria-label="My profile">
              <Avatar name={profile?.username ?? "You"} photo={profile?.photo} small />
            </a>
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
                const day = pact.today ?? checkInDay;
                const date = checkInDateFormatter.format(new Date(day));
                const snapshotIsPast = (observedDays[pact.timeZone ?? TIMEZONE] ?? day) > day;
                return (
                  <article className="pact-row" key={pact.id}>
                    <div>
                      <h2>{pact.name}</h2>
                      <div className="pact-progress">
                        <span>
                          {pact.scheduleLabel ?? pact.frequency} · {count} submitted {snapshotIsPast ? `on ${date}` : "today"}
                        </span>
                      </div>
                      {pact.today && <p className="pact-timing">One approved proof per scheduled day · Submit before midnight ({zoneLabel(pact.timeZone)}) · Review closes 24 hours later</p>}
                    </div>
                    <button className="button secondary"
                      aria-label={`Submit proof for ${pact.name}`} onClick={() => openSubmission(pact.id)}>
                      <Plus size={16} /> Submit proof
                    </button>
                    <div className="pact-check-ins">
                      <h3>{snapshotIsPast ? `Check-ins for ${date}` : "Today’s check-ins"}</h3>
                      {mine?.dayStatus === "off_schedule" && <p className="pact-timing">Practice proof you submit today appears in your history without check-in credit.</p>}
                      <ul className="pact-check-in-list" role="list">
                        {pact.checkIns.map((member) => {
                          const statuses = checkInStatuses.filter((status) => member[status] > 0);
                          return (
                            <li key={member.memberId}>
                              {member.profile ? (
                                <a className="profile-member-link" href={member.mine ? "/profile" : `/profiles/${member.profile.username}`}>
                                  <Avatar name={member.profile.username} photo={member.profile.photo} small />
                                  <strong>{member.label}</strong>
                                </a>
                              ) : <strong>{member.label}</strong>}
                              <div className="pact-member-result">
                                <div className="pact-check-in-statuses">
                                  {member.dayStatus && <strong className="pact-day-status" data-status={member.dayStatus}>{dayLabels[member.dayStatus]}</strong>}
                                  {!member.dayStatus && !statuses.length && <span className="muted">No check-in yet</span>}
                                  {statuses.map((status) => (
                                    <StatusBadge key={status} status={status} count={member[status]} />
                                  ))}
                                </div>
                                {(member.streak !== undefined || member.missed !== undefined) && (
                                  <p className="pact-timing pact-member-metrics">
                                    {member.streak !== undefined && <span>Streak {member.streak}</span>}
                                    {member.missed !== undefined && <span>Missed {member.missed}</span>}
                                  </p>
                                )}
                                {member.lastResult && (
                                  <p className="pact-timing">
                                    {checkInDateFormatter.format(new Date(member.lastResult.day))} · {dayLabels[member.lastResult.status]}
                                  </p>
                                )}
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  </article>
                );
              })}
              {pacts.some((pact) => !pact.today) && <p className="pact-cutoff">Daily activity shown in Pacific time</p>}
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
                        ? "Proof from friends appears here when it’s eligible for peer review."
                        : "Try another search or share your first proof."}
                    </p>
                  </div>
                ) : (
                  filtered.map((proof) => {
                    const pact = pacts.find((item) => item.id === proof.pactId);
                    const today = observedDays[pact?.timeZone ?? TIMEZONE] ?? pact?.today ?? checkInDay;
                    const proofDay = proof.pactDay ?? dayKey(proof.submittedAt, pact?.timeZone);
                    return (
                      <button
                        key={proof.id}
                        className="proof-row"
                        onClick={() => {
                          setSelected(proof.id);
                          setError("");
                          setReason("");
                          setClarification("");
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
                                {pact?.name}{proof.difficulty && ` · ${proof.difficulty}`}
                              </span>
                              <span>·</span>
                              {proof.video ? "Video proof" : proof.image ? "Photo proof" : "Written explanation"}
                            </span>
                          </div>
                        </div>
                        <div className="proof-author">
                          <Avatar name={proof.authorProfile?.username ?? proof.author} photo={proof.authorProfile?.photo} small />
                          <span>
                            <strong>
                              {proof.mine ? "You" : proof.author}
                            </strong>
                            <small>
                              {proofDay === today ? "Today" : checkInDateFormatter.format(new Date(proofDay))}
                            </small>
                          </span>
                        </div>
                        <ProofStatus proof={proof} />
                        <ArrowUpRight
                          className="row-arrow"
                          size={17}
                          aria-hidden="true"
                        />
                      </button>
                    );
                  })
                )}
              </div>
            </section>

          )}
        </main>
      </div>

      {modal === "submit" && activePact && (
        <ProofCapture pactId={activePact.id} pactName={activePact.name} proofChecksEnabled={proofChecksEnabled} directUploads={directUploads} close={closeModal} onSaved={() => {
          closeModal();
          setNotice("Proof saved to submission history.");
        }} />
      )}

      {currentProof && (
        <Modal title={currentProof.problem} close={closeModal} dismissDisabled={saving}>
          <div className="detail-meta">
            <span>
              {currentPact?.name} {currentProof.number && `· #${currentProof.number} · ${currentProof.difficulty}`}
            </span>
            <ProofStatus proof={currentProof} />
          </div>
          <div className="detail-author">
            <Avatar name={currentProof.authorProfile?.username ?? currentProof.author} photo={currentProof.authorProfile?.photo} small />
            <div>
              {currentProof.authorProfile ? (
                <a className="profile-member-link" href={currentProof.mine ? "/profile" : `/profiles/${currentProof.authorProfile.username}`}>
                  <strong>{currentProof.author}</strong>
                </a>
              ) : <strong>{currentProof.author}</strong>}
              <small>
                Submitted {submittedLabel(currentProof.submittedAt, currentPact?.timeZone)} · {zoneLabel(currentPact?.timeZone)}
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
          {currentProof.video && (
            <video
              className="proof-image"
              src={currentProof.video}
              controls
              playsInline
              preload="metadata"
              aria-label={`Video proof for ${currentProof.problem}`}
            />
          )}
          {currentProof.review && (
            <div className="review-note">
              <strong>Peer feedback</strong>
              <p>{currentProof.review}</p>
            </div>
          )}
          {currentProof.assessment && (
            <div className="proof-assessment">
              <strong>{assessmentLabels[currentProof.assessment]}</strong>
              <p>{currentProof.assessmentNote || assessmentDescriptions[currentProof.assessment]}</p>
            </div>
          )}
          {currentProof.clarification && (
            <div className="proof-assessment">
              <strong>Author clarification</strong>
              <p>{currentProof.clarification}</p>
            </div>
          )}
          {currentProof.canClarify && (
            <form className="proof-clarification" onSubmit={clarifyProof}>
              <label>
                Add clarification
                <textarea rows={3} maxLength={1000} required value={clarification}
                  onChange={(event) => setClarification(event.target.value)}
                  placeholder="Explain what the reviewer should look for in your original proof." />
              </label>
              <p className="form-note">Clarify your original proof within 24 hours after the submission cutoff.</p>
              <button type="submit" className="button primary" disabled={saving || !clarification.trim()}>Save clarification</button>
            </form>
          )}
          {currentProof.mine && (
            <div className="modal-actions">
              {currentProof.posted ? (
                <a className="button secondary" href="/profile">View on profile</a>
              ) : profile ? (
                <button type="button" className="button secondary" disabled={saving}
                  onClick={() => void persist(() => postProof(currentProof.id), "Added to your profile as a private post.")}>
                  <Plus size={16} aria-hidden="true" /> Add to profile
                </button>
              ) : (
                <a className="button secondary" href="/profile">Set up your profile</a>
              )}
            </div>
          )}
          {currentProof.mine && error && <p className="form-error" role="alert">{error}</p>}
          {currentProof.canReview && (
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
