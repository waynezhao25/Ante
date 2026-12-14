"use client";

import { useContext, useEffect, useRef } from "react";
import { createFlameRenderer } from "./flame-renderer";
import { FlameContext } from "./landing-motion";
import styles from "./streak-flame.module.css";

export default function StreakFlame() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const renderer = useContext(FlameContext);

  useEffect(() => {
    if (!canvas.current) return;
    const flame = createFlameRenderer(canvas.current);
    if (!flame) canvas.current.dataset.fallback = "";
    if (renderer) renderer.current = flame;
    return () => {
      if (renderer) renderer.current = null;
      flame?.destroy();
    };
  }, [renderer]);

  return (
    <canvas ref={canvas} className={styles.canvas} aria-hidden="true" width={640} height={640} />
  );
}
