"use client";

import { useState } from "react";
import { Selector } from "@astryxdesign/core/Selector";
import { Globe, LockKeyhole } from "lucide-react";
import type { PostVisibility } from "../../lib/profiles";
import { setPostVisibility } from "./actions";

const options = [
  { value: "private", label: "Private", icon: <LockKeyhole size={15} aria-hidden="true" />, description: "Only you" },
  { value: "public", label: "Public", icon: <Globe size={15} aria-hidden="true" />, description: "Anyone with your profile link" },
];

export default function PostVisibilityControl({ id, initial }: { id: string; initial: PostVisibility }) {
  const [value, setValue] = useState(initial);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function change(next: string) {
    if ((next !== "private" && next !== "public") || next === value || pending) return;
    setPending(true);
    setError("");
    try {
      const failure = await setPostVisibility(id, next);
      if (failure) setError(failure);
      else setValue(next);
    } catch {
      setError("Couldn’t update post visibility. Try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <Selector
      label="Post visibility"
      isLabelHidden
      variant="secondary"
      width={136}
      options={options}
      value={value}
      onChange={change}
      isDisabled={pending}
      isLoading={pending}
      status={error ? { type: "error", message: error } : undefined}
    />
  );
}
