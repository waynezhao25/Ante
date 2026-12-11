import { notFound } from "next/navigation";
import { account } from "../../account/store";
import { db } from "../../database/postgres";
import { readPublicPosts } from "../../database/profile-posts";
import { readMemberProfile } from "../../database/profiles";
import { USERNAME_PATTERN } from "../../lib/profiles";
import ProfileFrame from "../../profile/profile-frame";
import ProfileHeader from "../../profile/profile-header";
import PostFeed from "../../profile/posts/post-feed";

export default async function MemberProfilePage({ params }: { params: Promise<{ username: string }> }) {
  const { username } = await params;
  if (!USERNAME_PATTERN.test(username)) notFound();
  const user = await account();
  const sql = db();
  const [profile, posts] = await Promise.all([
    readMemberProfile(sql, username, user?.id ?? null),
    readPublicPosts(sql, username, user?.id ?? null),
  ]);
  if (!profile) notFound();

  return (
    <ProfileFrame>
      <ProfileHeader initial={profile} />
      <PostFeed posts={posts} />
    </ProfileFrame>
  );
}
