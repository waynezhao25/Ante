"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { Check, Clock3, X } from "lucide-react";
import type { Status } from "../lib/proofs";

export function Avatar({
  name,
  photo,
  small = false,
}: {
  name: string;
  photo?: string;
  small?: boolean;
}) {
  return (
    <span
      className={`avatar avatar-${name.toLowerCase()} ${small ? "small" : ""}`}
      aria-hidden="true"
    >
      {photo ? <img src={photo} alt="" /> : name.replace(/^@/, "").slice(0, 1).toUpperCase()}
    </span>
  );
}

export function StatusBadge({ status, count }: { status: Status; count?: number }) {
  const label = status === "pending"
    ? "Awaiting review"
    : status === "approved" ? "Approved" : "Needs revision";
  return (
    <span className={`badge ${status}`}>
      {status === "approved" ? (
        <Check size={13} />
      ) : status === "pending" ? (
        <Clock3 size={13} />
      ) : (
        <X size={13} />
      )}
      {count === undefined ? label : `${count} ${label.toLowerCase()}`}
    </span>
  );
}

export function Modal({
  title,
  children,
  close,
  dismissDisabled = false,
  dismissOnBackdrop = true,
  className,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  dismissDisabled?: boolean;
  dismissOnBackdrop?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    const trigger = document.activeElement;
    dialog?.showModal();
    return () => {
      dialog?.close();
      if (trigger instanceof HTMLElement && trigger.isConnected)
        trigger.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={className}
      onCancel={(event) => {
        event.preventDefault();
        if (!dismissDisabled) close();
      }}
      onClick={(event) => {
        if (dismissOnBackdrop && !dismissDisabled && event.target === event.currentTarget) close();
      }}
      aria-labelledby={titleId}
    >
      <div className="modal-heading">
        <h2 id={titleId}>{title}</h2>
        <button
          className="icon-button"
          aria-label="Close dialog"
          disabled={dismissDisabled}
          onClick={close}
        >
          <X size={20} />
        </button>
      </div>
      {children}
    </dialog>
  );
}
