"use client";

import { LinkProvider } from "@astryxdesign/core/Link";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  createContext,
  useContext,
  useRef,
  type ComponentProps,
  type ReactNode,
  type RefObject,
} from "react";
import type { createFlameRenderer } from "./flame-renderer";

type Renderer = ReturnType<typeof createFlameRenderer>;
export const FlameContext = createContext<RefObject<Renderer> | null>(null);

export function LandingLink({ href, ...props }: ComponentProps<typeof Link>) {
  const flame = useContext(FlameContext);
  const router = useRouter();

  return (
    <Link
      {...props}
      href={href}
      onNavigate={(event) => {
        // Only account routes leave the landing page. Hash links, new tabs and
        // offscreen actions should navigate immediately without a transition.
        if (typeof href !== "string" || !href.startsWith("/?")) return;
        if (flame?.current?.disperse(() => router.push(href))) {
          event.preventDefault();
          router.prefetch(href);
        }
      }}
    />
  );
}

export default function LandingMotion({ children }: { children: ReactNode }) {
  const flame = useRef<Renderer>(null);
  return (
    <FlameContext value={flame}>
      <LinkProvider component={LandingLink}>{children}</LinkProvider>
    </FlameContext>
  );
}
