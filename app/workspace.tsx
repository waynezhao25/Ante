"use client";

import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Link } from "@astryxdesign/core/Link";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { TextArea } from "@astryxdesign/core/TextArea";
import { TextInput } from "@astryxdesign/core/TextInput";
import { ArrowUpRight, Check, CheckCheck, CircleHelp, FileText, Plus, Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import Brand from "./components/brand";
import ProofCapture from "./components/proof-capture";
import { Avatar, Modal, StatusBadge, WorkspaceNav } from "./components/workspace-ui";
import styles from "./components/workspace.module.css";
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

type SaveAction = "approved" | "rejected" | "clarification" | "profile";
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
  return <StatusBadge status={proof.status} label={label} />;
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
  const [saveAction, setSaveAction] = useState<SaveAction | null>(null);
  const saving = saveAction !== null;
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
  async function persist(
    action: SaveAction,
    operation: () => Promise<string | null>,
    message: string,
  ) {
    if (saving) return;
    setSaveAction(action);
    setError("");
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
      setSaveAction(null);
    }
  }
  function reviewProof(status: "approved" | "rejected") {
    if (!currentProof?.canReview) return;
    void persist(status, () => saveReview(currentProof.id, status, reason), "Review saved.");
  }
  function clarifyProof(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!currentProof?.canClarify) return;
    void persist(
      "clarification",
      () => saveClarification(currentProof.id, clarification),
      "Clarification saved. Your proof is ready for another review.",
    );
  }

  return (
    <div className={`app-shell ${styles.workspace}`}>
      <a href="#workspace-content" className="skip-link">
        Skip to content
      </a>
      <aside className="sidebar">
        <Brand />
        <div className="workspace-label">WORKSPACE</div>
        <WorkspaceNav view={view} onNavigate={navigate} reviewCount={reviewQueue.length} />
        <div className="sidebar-bottom">
          <Button
            className={styles.help}
            variant="ghost"
            label="How it works"
            icon={<CircleHelp size={17} aria-hidden />}
            onClick={() => setModal("help")}
          />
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
            <Link href="/" hasUnderline={false}>Manage pacts and invitations</Link>
            <span className="mobile-help">
              <IconButton
                variant="ghost"
                label="How it works"
                icon={<CircleHelp size={18} aria-hidden />}
                onClick={() => setModal("help")}
              />
            </span>
            <a className="topbar-profile-link" href="/profile" aria-label="My profile">
              <Avatar name={profile?.username ?? "You"} photo={profile?.photo} size={28} />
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
            <Button
              variant="primary"
              label="Create a pact"
              icon={<Plus size={18} aria-hidden />}
              href="/?flow=create"
            />
          </div>

          {notice && (
            <Banner
              className={styles.notice}
              status="success"
              role="status"
              title={notice}
              isDismissable
              dismissLabel="Dismiss notification"
              onDismiss={() => setNotice("")}
            />
          )}

          {view === "overview" ? (
            <section className="pact-list" aria-label="Habit pacts">
              {pacts.length === 0 && <p>Create a pact or <Link href="/?flow=join">join one with a friend</Link> to start checking in.</p>}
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
                    <Button
                      label="Submit proof"
                      aria-label={`Submit proof for ${pact.name}`}
                      variant="secondary"
                      icon={<Plus size={16} aria-hidden />}
                      onClick={() => openSubmission(pact.id)}
                    />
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
                                  <Avatar name={member.profile.username} photo={member.profile.photo} size={28} />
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
              <div className={styles.toolbar}>
                {view === "history" && (
                  <SegmentedControl label="Filter submissions" value={filter} onChange={setFilter}>
                    <SegmentedControlItem value="all" label="Everyone" />
                    <SegmentedControlItem value="mine" label="My proofs" />
                    <SegmentedControlItem value="pending" label="Pending" />
                  </SegmentedControl>
                )}
                <TextInput
                  type="search"
                  enterKeyHint="search"
                  label="Search submissions"
                  isLabelHidden
                  placeholder="Search proofs…"
                  startIcon={<Search size={16} aria-hidden />}
                  value={query}
                  onChange={setQuery}
                  hasClear
                  containerClassName={styles.search}
                />
              </div>
              <div className="feed-column-labels" aria-hidden="true">
                <span>SUBMISSION</span>
                <span>SHARED BY</span>
                <span>STATUS</span>
                <span />
              </div>
              <div className="proof-list" aria-live="polite">
                {filtered.length === 0 ? (
                  <EmptyState
                    icon={<CheckCheck size={30} aria-hidden />}
                    headingLevel={2}
                    title={view === "reviews" && !normalizedQuery
                      ? "No proofs awaiting review."
                      : "No submissions found."}
                    description={view === "reviews" && !normalizedQuery
                      ? "Proof from friends appears here when it’s eligible for peer review."
                      : normalizedQuery ? "Try another search." : "Try another filter or share your first proof."}
                  />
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
                          <Avatar name={proof.authorProfile?.username ?? proof.author} photo={proof.authorProfile?.photo} size={28} />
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
            <Avatar name={currentProof.authorProfile?.username ?? currentProof.author} photo={currentProof.authorProfile?.photo} size={28} />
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
              <TextArea
                label="Add clarification"
                description="Clarify your original proof within 24 hours after the submission cutoff."
                rows={3}
                htmlMaxLength={1000}
                isRequired
                isReadOnly={saving}
                value={clarification}
                onChange={setClarification}
                placeholder="Explain what the reviewer should look for in your original proof."
              />
              <Button
                className={styles.saveClarification}
                type="submit"
                label="Save clarification"
                variant="primary"
                isLoading={saveAction === "clarification"}
                isDisabled={saving || !clarification.trim()}
              />
            </form>
          )}
          {currentProof.mine && (
            <div className="modal-actions">
              {currentProof.posted ? (
                <Button variant="secondary" href="/profile" label="View on profile" />
              ) : profile ? (
                <Button
                  variant="secondary"
                  label="Add to profile"
                  icon={<Plus size={16} aria-hidden />}
                  isLoading={saveAction === "profile"}
                  isDisabled={saving}
                  onClick={() => void persist(
                    "profile",
                    () => postProof(currentProof.id),
                    "Added to your profile as a private post.",
                  )}
                />
              ) : (
                <Button variant="secondary" href="/profile" label="Set up your profile" />
              )}
            </div>
          )}
          {currentProof.canReview && (
            <TextArea
              containerClassName={styles.reviewNote}
              label="Review note"
              description="A note is required to request a revision. Your review updates the proof’s status immediately."
              rows={3}
              value={reason}
              isReadOnly={saving}
              htmlMaxLength={1000}
              onChange={setReason}
              placeholder="What went well? What could be clearer?"
            />
          )}
          {error && <Banner className={styles.notice} status="error" role="alert" title={error} />}
          {currentProof.canReview && (
            <div className="modal-actions">
              <Button
                variant="secondary"
                label="Request revision"
                isLoading={saveAction === "rejected"}
                isDisabled={saving}
                onClick={() => reviewProof("rejected")}
              />
              <Button
                variant="primary"
                label="Approve proof"
                icon={<Check size={17} aria-hidden />}
                isLoading={saveAction === "approved"}
                isDisabled={saving}
                onClick={() => reviewProof("approved")}
              />
            </div>
          )}
        </Modal>
      )}

      {modal === "help" && (
        <Modal title="How pacts work" close={closeModal}>
          <p>Create or join a pact, share your work, and review submissions from other members.</p>
          <Button
            className={styles.closeHelp}
            label="Close"
            variant="primary"
            width="100%"
            onClick={closeModal}
          />
        </Modal>
      )}
    </div>
  );
}
