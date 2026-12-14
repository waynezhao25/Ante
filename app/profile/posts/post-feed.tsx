"use client";

import { useEffect, useRef, useState } from "react";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Link } from "@astryxdesign/core/Link";
import { FileText, LockKeyhole, Play } from "lucide-react";
import { Modal } from "../../components/workspace-ui";
import { dayKey, TIMEZONE } from "../../lib/proofs";
import type { ProfilePost } from "../../lib/profiles";
import PostVideo from "./post-video";
import PostVisibilityControl from "./post-visibility";
import styles from "../profile.module.css";

const dateFormat = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: TIMEZONE,
});

function PostTile({ post, owner, open }: { post: ProfilePost; owner: boolean; open: () => void }) {
  const preview = useRef<HTMLVideoElement>(null);
  const [nearViewport, setNearViewport] = useState(false);
  const isPrivate = owner && post.visibility === "private";
  const description = post.text.trim();
  const previewId = post.pactName || description ? `post-preview-${post.id}` : undefined;

  useEffect(() => {
    const video = preview.current;
    if (!video) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      setNearViewport(true);
      observer.disconnect();
    }, { rootMargin: "160px" });
    observer.observe(video);
    return () => observer.disconnect();
  }, []);

  return (
    <button type="button" className={`profile-post-tile ${post.media?.kind ?? "note"}`}
      aria-label={`Open ${post.title}${isPrivate ? ", private post" : ""}`}
      aria-describedby={previewId} onClick={open}>
      {post.media?.kind === "photo" ? (
        <img src={post.media.src} alt="" loading="lazy" />
      ) : post.media?.kind === "video" ? (
        <>
          <video ref={preview} src={nearViewport ? post.media.src : undefined}
            muted playsInline preload="metadata" aria-hidden="true"
            onLoadedMetadata={({ currentTarget: video }) => {
              if (video.duration > 0) video.currentTime = Math.min(0.08, video.duration / 2);
            }} />
          <span className="profile-tile-icon profile-tile-play" aria-hidden="true"><Play size={17} /></span>
        </>
      ) : (
        <span className="profile-tile-note">
          <FileText size={16} aria-hidden="true" />
          <span>{post.title}</span>
        </span>
      )}
      {previewId && (
        <span className="profile-tile-preview" id={previewId}>
          {post.pactName && <strong>{post.pactName}</strong>}
          {description && <span>{description}</span>}
        </span>
      )}
      {isPrivate && <span className="profile-tile-icon profile-tile-lock" aria-hidden="true"><LockKeyhole size={13} /></span>}
    </button>
  );
}

export default function PostFeed({ posts, owner = false }: { posts: ProfilePost[]; owner?: boolean }) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = posts.find((post) => post.id === selectedId);

  return (
    <section className="profile-feed" aria-label="Posts">
      {posts.length ? (
        <ul className="profile-post-grid" role="list">
          {posts.map((post) => (
            <li key={post.id}><PostTile post={post} owner={owner} open={() => setSelectedId(post.id)} /></li>
          ))}
        </ul>
      ) : (
        <EmptyState
          title={owner ? "No posts yet." : "No public posts yet."}
          headingLevel={2}
          isCompact
          actions={owner && (
            <Link href="/pacts?view=history" hasUnderline>
              Choose a proof from submission history <span aria-hidden="true">→</span>
            </Link>
          )}
        />
      )}
      {selected && (
        <Modal title={selected.title} width={720} close={() => setSelectedId(null)}>
          <div className={`profile-post-meta ${styles.postMeta}`}>
            <div>
              <strong>{selected.media?.kind === "video" ? "Video" : selected.media?.kind === "photo" ? "Photo" : "Note"}</strong>
              <time dateTime={selected.postedAt}>
                {dayKey(selected.postedAt) === dayKey(new Date()) ? "Today" : dateFormat.format(new Date(selected.postedAt))}
              </time>
            </div>
            {owner && <PostVisibilityControl id={selected.id} initial={selected.visibility} />}
          </div>
          {selected.pactName && <p className="profile-post-pact">{selected.pactName}</p>}
          {selected.text.trim() && <p className="profile-post-text">{selected.text}</p>}
          {selected.media?.kind === "photo" && (
            <img className="profile-post-photo" src={selected.media.src} alt={`Photo for ${selected.title}`} />
          )}
          {selected.media?.kind === "video" && <PostVideo src={selected.media.src} title={selected.title} />}
        </Modal>
      )}
    </section>
  );
}
