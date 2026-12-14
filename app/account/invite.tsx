"use client";

import { Button } from "@astryxdesign/core/Button";
import { Copy } from "lucide-react";
import { useState } from "react";

export default function Invite({ token }: { token: string }) {
  const [message, setMessage] = useState("");

  async function copy() {
    const link = new URL("/", window.location.origin);
    link.searchParams.set("invite", token);
    try {
      await navigator.clipboard.writeText(link.href);
      setMessage("Invite link copied.");
    } catch {
      setMessage(link.href);
    }
  }

  return (
    <div>
      <Button label="Copy invite link" icon={<Copy size={16} aria-hidden />} clickAction={copy} />
      <small role="status">{message}</small>
    </div>
  );
}
