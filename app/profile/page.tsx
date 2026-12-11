import { redirect } from "next/navigation";
import { account } from "../account/store";
import { db } from "../database/postgres";
import { readOwnPosts } from "../database/profile-posts";
import { readOwnProfile } from "../database/profiles";
import ProfileFrame from "./profile-frame";
import ProfileHeader from "./profile-header";
import PostFeed from "./posts/post-feed";

export default async function ProfilePage() {
  const user = await account();
  if (!user) redirect("/?mode=signin");
  const sql = db();
  const [profile, posts] = await Promise.all([readOwnProfile(sql, user.id), readOwnPosts(sql, user.id)]);

  return (
    <ProfileFrame>
      <ProfileHeader initial={profile} editable />
      <PostFeed posts={posts} owner />
    </ProfileFrame>
  );
}
