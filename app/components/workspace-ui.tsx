"use client";

import { Avatar as AstryxAvatar, type AvatarSize } from "@astryxdesign/core/Avatar";
import { Badge, type BadgeVariant } from "@astryxdesign/core/Badge";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Layout, LayoutContent } from "@astryxdesign/core/Layout";
import { SideNavItem } from "@astryxdesign/core/SideNav";
import { Check, CheckCheck, Clock3, History, LayoutDashboard, UserRound, X } from "lucide-react";
import type { ReactNode } from "react";
import type { Status, View } from "../lib/proofs";
import styles from "./workspace.module.css";

const destinations = [
  { view: "overview", label: "My pacts", Icon: LayoutDashboard, href: "/pacts" },
  { view: "history", label: "Submission history", Icon: History, href: "/pacts?view=history" },
  { view: "reviews", label: "Review queue", Icon: CheckCheck, href: "/pacts?view=reviews" },
] as const;

type WorkspaceNavProps =
  { view: "profile" } | { view: View; onNavigate: (view: View) => void; reviewCount: number };

export function WorkspaceNav(props: WorkspaceNavProps) {
  return (
    <nav className={styles.navigation} aria-label="Main navigation">
      {destinations.map(({ view, label, Icon, href }) => (
        <SideNavItem
          key={view}
          className={styles.navItem}
          label={label}
          icon={<Icon size={17} aria-hidden />}
          isSelected={props.view === view}
          href={props.view === "profile" ? href : undefined}
          onClick={props.view === "profile" ? undefined : () => props.onNavigate(view)}
          endContent={
            view === "reviews" && props.view !== "profile" ? (
              <Badge label={props.reviewCount} />
            ) : undefined
          }
        />
      ))}
      {props.view === "profile" && (
        <SideNavItem
          className={styles.navItem}
          href="/profile"
          icon={<UserRound size={17} aria-hidden />}
          isSelected
          label="Profile"
        />
      )}
    </nav>
  );
}

export function Avatar({
  name,
  photo,
  size = 36,
}: {
  name: string;
  photo?: string;
  size?: AvatarSize;
}) {
  // Every caller supplies the name or link label alongside the decorative face.
  return (
    <AstryxAvatar
      name={name.replace(/^@/, "")}
      src={photo}
      size={size}
      tooltip={false}
      aria-hidden="true"
    />
  );
}

const statuses = {
  pending: { label: "Awaiting review", variant: "warning", Icon: Clock3 },
  approved: { label: "Approved", variant: "success", Icon: Check },
  rejected: { label: "Needs revision", variant: "error", Icon: X },
} satisfies Record<Status, { label: string; variant: BadgeVariant; Icon: typeof Check }>;

export function StatusBadge({
  status,
  count,
  label,
}: {
  status: Status;
  count?: number;
  label?: string;
}) {
  const { label: defaultLabel, variant, Icon } = statuses[status];
  return (
    <Badge
      variant={variant}
      label={
        label ?? (count === undefined ? defaultLabel : `${count} ${defaultLabel.toLowerCase()}`)
      }
      icon={!label && <Icon size={13} aria-hidden />}
    />
  );
}

export function Modal({
  title,
  children,
  close,
  dismissDisabled = false,
  dismissOnBackdrop = true,
  className,
  width = 580,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  dismissDisabled?: boolean;
  dismissOnBackdrop?: boolean;
  className?: string;
  width?: number;
}) {
  return (
    <Dialog
      className={className}
      width={width}
      maxHeight="calc(100dvh - 32px)"
      isOpen
      purpose={dismissOnBackdrop ? "info" : "form"}
      onOpenChange={(open) => {
        if (!open && !dismissDisabled) close();
      }}
    >
      <Layout
        header={
          <DialogHeader
            title={title}
            endContent={
              <IconButton
                label="Close dialog"
                variant="ghost"
                icon={<X size={20} aria-hidden />}
                isDisabled={dismissDisabled}
                onClick={close}
              />
            }
          />
        }
      >
        <LayoutContent className={styles.modalContent} label={title}>
          {children}
        </LayoutContent>
      </Layout>
    </Dialog>
  );
}
