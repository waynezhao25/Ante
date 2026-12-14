"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Avatar } from "@astryxdesign/core/Avatar";
import { Button } from "@astryxdesign/core/Button";
import { ClickableCard } from "@astryxdesign/core/ClickableCard";
import { FieldStatus } from "@astryxdesign/core/FieldStatus";
import { FileInput } from "@astryxdesign/core/FileInput";
import { IconButton } from "@astryxdesign/core/IconButton";
import { TextArea } from "@astryxdesign/core/TextArea";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Camera, Pencil } from "lucide-react";
import { BIO_LIMIT, PROFILE_PHOTO_LIMIT, type Profile } from "../lib/profiles";
import { saveProfile } from "./actions";
import styles from "./profile.module.css";

type Field = "username" | "bio" | "photo";

// TextInput forwards native constraints to its input alongside its ARIA state.
const usernameConstraints = {
  required: true,
  minLength: 3,
  maxLength: 24,
  pattern: "[A-Za-z0-9][A-Za-z0-9_]{2,23}",
};

export default function ProfileHeader({ initial, editable = false }: { initial: Profile | null; editable?: boolean }) {
  const [profile, setProfile] = useState(initial);
  const [editing, setEditing] = useState<Field | null>(null);
  const [draft, setDraft] = useState("");
  const [photo, setPhoto] = useState<File | null>(null);
  const [preview, setPreview] = useState<string>();
  const [pending, setPending] = useState<"save" | "remove" | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const savingRef = useRef(false);
  const returnFocus = useRef<Field | null>(null);
  const photoEditor = useRef<HTMLFormElement>(null);
  const saving = pending !== null;

  useEffect(() => {
    if (preview) return () => URL.revokeObjectURL(preview);
  }, [preview]);

  useEffect(() => {
    // FileInput exposes a button to keyboard users and hides the native picker.
    if (editing === "photo") photoEditor.current?.querySelector("button")?.focus();
    if (!editing && returnFocus.current) {
      const trigger = document.getElementById(`profile-edit-${returnFocus.current}`);
      // ClickableCard keeps its focusable button inside the card.
      (trigger?.querySelector("button") ?? trigger)?.focus();
      returnFocus.current = null;
    }
  }, [editing]);

  function choosePhoto(files: File | File[] | null) {
    const file = Array.isArray(files) ? files[0] : files;
    setPhoto(file);
    setPreview(file ? URL.createObjectURL(file) : undefined);
    setError("");
  }

  function open(field: Field) {
    if (savingRef.current) return;
    setNotice("");
    choosePhoto(null);
    setDraft(field === "photo" ? "" : profile?.[field] ?? "");
    setEditing(field);
  }

  function close() {
    returnFocus.current = editing;
    setEditing(null);
    choosePhoto(null);
  }

  function updateDraft(value: string) {
    setDraft(value);
    setError("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing || savingRef.current) return;
    const data = new FormData(event.currentTarget);
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const removing = submitter instanceof HTMLButtonElement && submitter.name === "removePhoto";
    if (removing) {
      data.set("removePhoto", "yes");
    } else if (editing === "photo") {
      // FileInput clears its picker after selection so the same file can be chosen again.
      if (!photo) return;
      data.set("photo", photo);
    }
    data.set("field", editing);
    savingRef.current = true;
    setPending(removing ? "remove" : "save");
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
      setPending(null);
    }
  }

  const canEditDetails = editable && Boolean(profile);
  const status = error ? { type: "error" as const, message: error } : undefined;
  const actions = (
    <div className="profile-inline-actions">
      {editing === "photo" && profile?.photo && (
        <Button
          type="submit"
          name="removePhoto"
          value="yes"
          label="Remove photo"
          variant="secondary"
          isDisabled={pending === "save"}
          isLoading={pending === "remove"}
        />
      )}
      <Button type="button" label="Cancel" variant="secondary" isDisabled={saving} onClick={close} />
      <Button
        type="submit"
        label="Save"
        variant="primary"
        isDisabled={pending === "remove" || (editing === "photo" && !photo)}
        isLoading={pending === "save"}
      />
    </div>
  );

  return (
    <section className="profile-identity" aria-label="Profile">
      <div className="profile-avatar-slot">
        <Avatar
          id={canEditDetails ? "profile-edit-photo" : undefined}
          name={profile?.username ?? "You"}
          src={preview ?? profile?.photo}
          size={72}
          alt={canEditDetails ? "Edit profile photo" : undefined}
          tooltip={canEditDetails ? "Edit profile photo" : false}
          aria-disabled={saving || undefined}
          onClick={canEditDetails ? () => open("photo") : undefined}
          status={canEditDetails && (
            <span className={styles.camera}><Camera size={15} aria-hidden="true" /></span>
          )}
        />
      </div>
      <div className="profile-username-slot">
        {editing === "username" ? (
          <form onSubmit={submit}>
            <TextInput
              {...usernameConstraints}
              id="profile-username"
              htmlName="username"
              label="Username"
              description="3–24 letters, numbers, or underscores. Start with a letter or number."
              autoComplete="username"
              autoCapitalize="none"
              hasAutoCorrect={false}
              hasSpellCheck={false}
              value={draft}
              onChange={updateDraft}
              isRequired
              isDisabled={saving}
              hasAutoFocus
              status={status}
            />
            {actions}
          </form>
        ) : (
          <div className="profile-username">
            <h1>{profile ? `@${profile.username}` : "Your profile"}</h1>
            {editable && (
              <IconButton
                id="profile-edit-username"
                label="Edit username"
                tooltip="Edit username"
                icon={<Pencil size={16} aria-hidden="true" />}
                variant="secondary"
                isDisabled={saving}
                onClick={() => open("username")}
              />
            )}
          </div>
        )}
      </div>
      <div className="profile-bio-slot">
        {editing === "bio" ? (
          <form onSubmit={submit}>
            <TextArea
              id="profile-bio"
              htmlName="bio"
              label="Bio"
              value={draft}
              onChange={updateDraft}
              rows={3}
              htmlMaxLength={BIO_LIMIT}
              isDisabled={saving}
              hasAutoFocus
              status={status}
            />
            {actions}
          </form>
        ) : canEditDetails ? (
          <ClickableCard
            id="profile-edit-bio"
            label="Edit bio"
            padding={3}
            isDisabled={saving}
            onClick={() => open("bio")}
          >
            <span className={styles.bio}>
              <span>{profile?.bio || "Add a bio"}</span>
              <Pencil size={14} aria-hidden="true" />
            </span>
          </ClickableCard>
        ) : profile?.bio ? (
          <p className="profile-bio-copy">{profile.bio}</p>
        ) : editable && editing !== "username" ? (
          <p className="profile-bio-copy">Choose a username to set up your profile.</p>
        ) : null}
      </div>
      {editing === "photo" && (
        <form className="profile-photo-editor" ref={photoEditor} onSubmit={submit}>
          <FileInput
            id="profile-photo"
            label="Profile photo"
            description="JPEG, PNG, or WebP up to 3 MB."
            accept="image/jpeg,image/png,image/webp"
            maxSize={PROFILE_PHOTO_LIMIT}
            value={photo}
            onChange={choosePhoto}
            isDisabled={saving}
            status={status}
          />
          {actions}
        </form>
      )}
      {notice && <FieldStatus className="profile-feedback" type="success" variant="detached" message={notice} />}
    </section>
  );
}
