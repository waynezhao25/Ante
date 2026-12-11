import { redirect } from "next/navigation";
import { account } from "../account/store";
import { db } from "../database/postgres";
import { readOwnProfile } from "../database/profiles";
import ProfileForm from "./profile-form";
import ProfileFrame from "./profile-frame";

export default async function ProfilePage() {
  const user = await account();
  if (!user) redirect("/?mode=signin");
  const profile = await readOwnProfile(db(), user.id);

  return (
    <ProfileFrame>
      <h1>My profile</h1>
      <p className="profile-intro">Your profile is visible to people who share a pact with you.</p>
      <ProfileForm initial={profile} />
    </ProfileFrame>
  );
}
