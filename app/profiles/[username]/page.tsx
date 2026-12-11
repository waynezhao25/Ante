import { notFound } from "next/navigation";
import { account } from "../../account/store";
import { Avatar } from "../../components/workspace-ui";
import { db } from "../../database/postgres";
import { readMemberProfile } from "../../database/profiles";
import { USERNAME_PATTERN } from "../../lib/profiles";
import ProfileFrame from "../../profile/profile-frame";

export default async function MemberProfilePage({ params }: { params: Promise<{ username: string }> }) {
  const { username } = await params;
  if (!USERNAME_PATTERN.test(username)) notFound();
  const user = await account();
  const profile = user && await readMemberProfile(db(), username, user.id);
  if (!profile) notFound();

  return (
    <ProfileFrame>
      <div className="member-profile">
        <Avatar name={profile.username} photo={profile.photo} />
        <div>
          <h1>@{profile.username}</h1>
          {profile.bio && <p>{profile.bio}</p>}
        </div>
      </div>
    </ProfileFrame>
  );
}
