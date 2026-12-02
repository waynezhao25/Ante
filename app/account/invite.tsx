"use client";
import { useState } from "react";
export default function Invite({token}:{token:string}) {
  const [message,setMessage]=useState("");
  async function copy() {
    const link=new URL("/",window.location.origin);
    link.searchParams.set("invite",token);
    try { await navigator.clipboard.writeText(link.href); setMessage("Invite link copied."); }
    catch { setMessage(link.href); }
  }
  return <div><button className="button secondary" onClick={copy}>Copy invite link</button><small role="status">{message}</small></div>;
}
