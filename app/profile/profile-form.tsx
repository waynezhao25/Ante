"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Check } from "lucide-react";
import { Avatar } from "../components/workspace-ui";
import { BIO_LIMIT, PROFILE_PHOTO_LIMIT, type Profile } from "../lib/profiles";
import { saveProfile } from "./actions";

export default function ProfileForm({ initial }: { initial: Profile | null }) {
  const [profile, setProfile] = useState(initial);
  const [username, setUsername] = useState(initial?.username ?? "");
  const [bio, setBio] = useState(initial?.bio ?? "");
  const [localPhoto, setLocalPhoto] = useState<string>();
  const [remove, setRemove] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ error: string; field?: string } | null>(null);
  const [saved, setSaved] = useState(false);
  const photoInput = useRef<HTMLInputElement>(null);
  const saveInFlight = useRef(false);
  const photo = localPhoto ?? (remove ? undefined : profile?.photo);

  useEffect(() => {
    if (!localPhoto) return;
    return () => URL.revokeObjectURL(localPhoto);
  }, [localPhoto]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saveInFlight.current) return;
    const data = new FormData(event.currentTarget);
    if (remove) data.set("removePhoto", "yes");
    saveInFlight.current = true;
    setSaving(true);
    setFeedback(null);
    setSaved(false);
    try {
      const result = await saveProfile(data);
      if ("error" in result) {
        setFeedback(result);
      } else {
        setProfile(result.profile);
        setUsername(result.profile.username);
        setBio(result.profile.bio);
        setLocalPhoto(undefined);
        setRemove(false);
        if (photoInput.current) photoInput.current.value = "";
        setSaved(true);
      }
    } catch {
      setFeedback({ error: "Couldn’t confirm the save. Try again." });
    } finally {
      saveInFlight.current = false;
      setSaving(false);
    }
  }

  return (
    <form className="profile-editor" onSubmit={submit} onChange={() => setSaved(false)}>
      <fieldset disabled={saving}>
        <div className="profile-photo-field">
          <Avatar name={username.trim() || "You"} photo={photo} />
          <div>
            <label htmlFor="profile-photo">Profile photo</label>
            <input
              ref={photoInput} id="profile-photo" name="photo" type="file"
              accept="image/jpeg,image/png,image/webp" aria-describedby="profile-photo-hint"
              aria-invalid={feedback?.field === "photo" || undefined}
              onChange={({ currentTarget }) => {
                const file = currentTarget.files?.[0];
                setLocalPhoto(undefined);
                setFeedback(null);
                if (!file) return;
                if (file.size > PROFILE_PHOTO_LIMIT) {
                  currentTarget.value = "";
                  setFeedback({ error: "Choose a photo up to 3 MB.", field: "photo" });
                  return;
                }
                setLocalPhoto(URL.createObjectURL(file));
                setRemove(false);
              }}
            />
            <small id="profile-photo-hint">JPEG, PNG, or WebP up to 3 MB.</small>
            {photo && (
              <button className="profile-text-button" type="button" onClick={() => {
                if (photoInput.current) photoInput.current.value = "";
                setLocalPhoto(undefined);
                setRemove(true);
                setFeedback(null);
                setSaved(false);
              }}>Remove photo</button>
            )}
            {remove && profile?.photo && (
              <button className="profile-text-button" type="button" onClick={() => setRemove(false)}>Undo removal</button>
            )}
          </div>
        </div>
        <div className="profile-fields">
          <label htmlFor="profile-username">Username</label>
          <input
            id="profile-username" name="username" autoComplete="username" autoCapitalize="none" spellCheck={false}
            required minLength={3} maxLength={24} pattern="[A-Za-z0-9][A-Za-z0-9_]{2,23}"
            value={username} onChange={(event) => setUsername(event.target.value)}
            aria-describedby="profile-username-hint" aria-invalid={feedback?.field === "username" || undefined}
          />
          <small id="profile-username-hint">3–24 letters, numbers, or underscores. Start with a letter or number.</small>
          <label className="profile-bio-label" htmlFor="profile-bio">
            Bio <span className="muted">(optional)</span>
          </label>
          <textarea
            id="profile-bio" name="bio" rows={4} maxLength={BIO_LIMIT} value={bio}
            onChange={(event) => setBio(event.target.value)} aria-invalid={feedback?.field === "bio" || undefined}
          />
          <small className="profile-character-count">{bio.length}/{BIO_LIMIT}</small>
        </div>
      </fieldset>
      {feedback && <p className="form-error" role="alert">{feedback.error}</p>}
      {saved && <p className="profile-saved" role="status"><Check size={16} aria-hidden="true" /> Profile saved.</p>}
      <div className="profile-form-actions">
        <button type="submit" className="button primary" disabled={saving}>{saving ? "Saving…" : "Save profile"}</button>
        {profile && <a className="button secondary" href={`/profiles/${profile.username}`}>View profile</a>}
      </div>
    </form>
  );
}
