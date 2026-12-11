import type { ReactNode } from "react";
import { ArrowLeft, History, LayoutDashboard, ListChecks, UserRound } from "lucide-react";
import Brand from "../components/brand";

export default function ProfileFrame({ children }: { children: ReactNode }) {
  return (
    <div className="app-shell profile-shell">
      <aside className="sidebar profile-sidebar">
        <Brand />
        <nav aria-label="Main navigation">
          <a className="nav-item" href="/pacts"><LayoutDashboard size={17} /> My pacts</a>
          <a className="nav-item" href="/pacts?view=history"><History size={17} /> Submission history</a>
          <a className="nav-item" href="/pacts?view=reviews"><ListChecks size={17} /> Review queue</a>
          <a className="nav-item active" href="/profile" aria-current="page"><UserRound size={17} /> Profile</a>
        </nav>
      </aside>
      <div className="main-shell">
        <header className="profile-page-header">
          <div>
            <a className="profile-back-link" href="/pacts"><ArrowLeft size={16} aria-hidden="true" /> My pacts</a>
            <div className="profile-mobile-brand"><Brand /></div>
          </div>
        </header>
        <main className="profile-page-main">{children}</main>
      </div>
    </div>
  );
}
