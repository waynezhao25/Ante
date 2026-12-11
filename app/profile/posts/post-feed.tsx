import { dayKey } from "../../lib/proofs";
import type { ProfilePost } from "../../lib/profiles";
import PostVideo from "./post-video";
import PostVisibilityControl from "./post-visibility";

const dateFormat = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "America/Los_Angeles",
});

export default function PostFeed({ posts, owner = false }: { posts: ProfilePost[]; owner?: boolean }) {
  const today = dayKey(new Date());
  return (
    <section className="profile-feed" aria-label="Posts">
      {!posts.length && (
        <div className="profile-feed-empty">
          <p>{owner ? "No posts yet." : "No public posts yet."}</p>
          {owner && <a href="/pacts?view=history">Choose a proof from submission history <span aria-hidden="true">→</span></a>}
        </div>
      )}
      {posts.map((post) => (
        <article className="profile-post" key={post.id} aria-label={post.title}>
          <header className="profile-post-meta">
            <div>
              <strong>{post.media?.kind === "video" ? "Video" : post.media?.kind === "photo" ? "Photo" : "Note"}</strong>
              <time dateTime={post.postedAt}>{dayKey(post.postedAt) === today ? "Today" : dateFormat.format(new Date(post.postedAt))}</time>
            </div>
            {owner && <PostVisibilityControl id={post.id} initial={post.visibility} />}
          </header>
          <h2>{post.title}</h2>
          {post.text && <p className="profile-post-text">{post.text}</p>}
          {post.media?.kind === "photo" && (
            <img className="profile-post-photo" src={post.media.src} alt={`Photo for ${post.title}`} loading="lazy" />
          )}
          {post.media?.kind === "video" && <PostVideo src={post.media.src} title={post.title} />}
        </article>
      ))}
    </section>
  );
}
