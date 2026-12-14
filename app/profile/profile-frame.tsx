import type { ReactNode } from "react";
import { Link } from "@astryxdesign/core/Link";
import { ArrowLeft } from "lucide-react";
import Brand from "../components/brand";
import { WorkspaceNav } from "../components/workspace-ui";
import styles from "./profile.module.css";

export default function ProfileFrame({ children }: { children: ReactNode }) {
  return (
    <div className="app-shell profile-shell">
      <aside className="sidebar profile-sidebar">
        <Brand />
        <WorkspaceNav view="profile" />
      </aside>
      <div className="main-shell">
        <header className="profile-page-header">
          <div>
            <Link className="profile-back-link" href="/pacts" color="secondary" isStandalone>
              <span className={styles.back}><ArrowLeft size={16} aria-hidden="true" /> My pacts</span>
            </Link>
            <div className="profile-mobile-brand"><Brand /></div>
          </div>
        </header>
        <main className="profile-page-main">{children}</main>
      </div>
    </div>
  );
}
