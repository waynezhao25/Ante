"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Camera, Pencil } from "lucide-react";
import { Avatar } from "../components/workspace-ui";
import { BIO_LIMIT, PROFILE_PHOTO_LIMIT, type Profile } from "../lib/profiles";
import { saveProfile } from "./actions";

type Field = "username" | "bio" | "photo";

export default function ProfileHeader({ initial, editable = false }: { initial: Profile | null; editable?: boolean }) {
  const [profile, setProfile] = useState(initial);
  const [editing, setEditing] = useState<Field | null>(null);
  const [preview, setPreview] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const savingRef = useRef(false);

  useEffect(() => {
    if (preview) return () => URL.revokeObjectURL(preview);
  }, [preview]);

  function open(field: Field) {
    if (savingRef.current) return;
    setError("");
    setNotice("");
    setPreview(undefined);
    setEditing(field);
  }

  function close() {
    setEditing(null);
    setPreview(undefined);
    setError("");
    requestAnimationFrame(() => document.getElementById(`profile-edit-${editing}`)?.focus());
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing || savingRef.current) return;
    const data = new FormData(event.currentTarget);
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    if (submitter instanceof HTMLButtonElement && submitter.name === "removePhoto") {
      data.delete("photo");
      data.set("removePhoto", "yes");
    }
    data.set("field", editing);
    savingRef.current = true;
    setSaving(true);
    setError("");
    try {
      const result = await saveProfile(data);
      if ("error" in result) setError(result.error);
      else {
        setProfile(result.profile);
        setNotice("Profile saved.");
        close();
      }
    } catch {
      setError("Couldn’t save your changes. Try again.");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  const canEditDetails = editable && Boolean(profile);
  const avatar = <Avatar name={profile?.username ?? "You"} photo={preview ?? profile?.photo} />;
  const actions = (
    <div className="profile-inline-actions">
      <button type="button" className="button secondary" disabled={saving} onClick={close}>Cancel</button>
      <button type="submit" className="button primary" disabled={saving}>{saving ? "Saving…" : "Save"}</button>
    </div>
  );

  return (
    <section className="profile-identity" aria-label="Profile">
      <div className="profile-avatar-slot">
        {canEditDetails ? (
          <button type="button" id="profile-edit-photo" className="profile-photo-trigger" aria-label="Edit profile photo" disabled={saving}
            onClick={() => open("photo")}>
            {avatar}
            <span className="profile-camera-badge"><Camera size={15} aria-hidden="true" /></span>
          </button>
        ) : avatar}
      </div>
      <div className="profile-username-slot">
        {editing === "username" ? (
          <form className="profile-inline-form" onSubmit={submit}>
            <label htmlFor="profile-username">Username</label>
            <input id="profile-username" name="username" required minLength={3} maxLength={24}
              pattern="[A-Za-z0-9][A-Za-z0-9_]{2,23}" defaultValue={profile?.username}
              autoComplete="username" autoCapitalize="none" spellCheck={false} disabled={saving} autoFocus
              aria-describedby="profile-username-hint" />
            <small id="profile-username-hint">3–24 letters, numbers, or underscores. Start with a letter or number.</small>
            {actions}
          </form>
        ) : (
          <div className="profile-username">
            <h1>{profile ? `@${profile.username}` : "Your profile"}</h1>
            {editable && (
              <button type="button" id="profile-edit-username" className="profile-edit-icon" aria-label="Edit username" disabled={saving}
                onClick={() => open("username")}>
                <Pencil size={16} aria-hidden="true" />
              </button>
            )}
          </div>
        )}
      </div>
      <div className="profile-bio-slot">
        {editing === "bio" ? (
          <form className="profile-inline-form" onSubmit={submit}>
            <label htmlFor="profile-bio">Bio</label>
            <textarea id="profile-bio" name="bio" rows={3} maxLength={BIO_LIMIT} defaultValue={profile?.bio}
              disabled={saving} autoFocus />
            {actions}
          </form>
        ) : canEditDetails ? (
          <button type="button" id="profile-edit-bio" className="profile-bio-box" aria-label="Edit bio" disabled={saving}
            onClick={() => open("bio")}>
            <span>{profile?.bio || "Add a bio"}</span>
            <Pencil size={14} aria-hidden="true" />
          </button>
        ) : profile?.bio ? (
          <p className="profile-bio-copy">{profile.bio}</p>
        ) : editable && editing !== "username" ? (
          <p className="profile-bio-copy">Choose a username to set up your profile.</p>
        ) : null}
      </div>
      {editing === "photo" && (
        <form className="profile-inline-form profile-photo-editor" onSubmit={submit}>
          <label htmlFor="profile-photo">Profile photo</label>
          <input id="profile-photo" name="photo" type="file" accept="image/jpeg,image/png,image/webp" disabled={saving} autoFocus
            aria-describedby="profile-photo-hint"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              setPreview(undefined);
              setError("");
              if (!file) return;
              if (file.size > PROFILE_PHOTO_LIMIT) {
                event.currentTarget.value = "";
                setError("Choose a photo up to 3 MB.");
              } else setPreview(URL.createObjectURL(file));
            }} />
          <small id="profile-photo-hint">JPEG, PNG, or WebP up to 3 MB.</small>
          <div className="profile-inline-actions">
            {profile?.photo && (
              <button type="submit" className="button secondary" name="removePhoto" value="yes" disabled={saving}>
                Remove photo
              </button>
            )}
            <button type="button" className="button secondary" disabled={saving} onClick={close}>Cancel</button>
            <button type="submit" className="button primary" disabled={saving || !preview}>{saving ? "Saving…" : "Save"}</button>
          </div>
        </form>
      )}
      {error && <p className="form-error profile-feedback" role="alert">{error}</p>}
      {notice && <p className="profile-feedback profile-saved" role="status">{notice}</p>}
    </section>
  );
}
