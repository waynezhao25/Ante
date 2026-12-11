"use client";

import { useRef, useState } from "react";
import { Check, ChevronDown, Globe, LockKeyhole } from "lucide-react";
import type { PostVisibility } from "../../lib/profiles";
import { setPostVisibility } from "./actions";

const options = [
  { value: "private", label: "Private", Icon: LockKeyhole, description: "Only you" },
  { value: "public", label: "Public", Icon: Globe, description: "Anyone with your profile link" },
] as const;

export default function PostVisibilityControl({ id, initial }: { id: string; initial: PostVisibility }) {
  const [value, setValue] = useState(initial);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const menu = useRef<HTMLDetailsElement>(null);
  const trigger = useRef<HTMLElement>(null);
  const selected = value === "public" ? options[1] : options[0];

  function close() {
    if (menu.current) menu.current.open = false;
    trigger.current?.focus();
  }

  async function change(next: PostVisibility) {
    close();
    if (next === value || pending) return;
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
    <div className="post-visibility-control">
      <details className="post-visibility" ref={menu}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape" && event.currentTarget.open) {
            event.preventDefault();
            event.stopPropagation();
            close();
          }
        }}>
        <summary ref={trigger} aria-label={`Post visibility: ${selected.label}`} aria-busy={pending}
          onClick={(event) => { if (pending) event.preventDefault(); }}>
          <selected.Icon size={14} aria-hidden="true" />
          {selected.label}
          <ChevronDown className="post-visibility-chevron" size={14} aria-hidden="true" />
        </summary>
        <div className="post-visibility-menu" aria-label="Post visibility options">
          {options.map(({ value: option, label, Icon, description }) => (
            <button type="button" key={option} aria-pressed={value === option} title={description}
              onClick={() => void change(option)} disabled={pending}>
              <Icon size={15} aria-hidden="true" /> {label}
              {value === option && <Check className="post-visibility-check" size={14} aria-hidden="true" />}
            </button>
          ))}
        </div>
      </details>
      {error && <p className="form-error post-visibility-error" role="alert">{error}</p>}
    </div>
  );
}
