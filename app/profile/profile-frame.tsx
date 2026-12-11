import type { ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import Brand from "../components/brand";

export default function ProfileFrame({ children }: { children: ReactNode }) {
  return (
    <div className="profile-page">
      <header className="profile-page-header">
        <Brand />
        <a href="/pacts"><ArrowLeft size={16} aria-hidden="true" /> My pacts</a>
      </header>
      <main className="profile-page-main">{children}</main>
    </div>
  );
}
