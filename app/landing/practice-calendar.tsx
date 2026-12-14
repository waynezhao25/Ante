"use client";

import { Check, UserRound, UsersRound } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import styles from "./practice-calendar.module.css";

const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const soloDays = [2, 11, 24];
const days = Array.from({ length: 28 }, (_, index) => ({
  number: index + 1,
  diagonal: Math.floor(index / weekdays.length) + index % weekdays.length,
}));

const playback = [
  { phase: "empty", duration: 500 },
  { phase: "solo", duration: 1400 },
  { phase: "together", duration: 2600 },
] as const;
type Phase = typeof playback[number]["phase"];

export default function PracticeCalendar() {
  const [phase, setPhase] = useState<Phase>("together");
  const calendar = useRef<HTMLDivElement>(null);
  const withFriend = phase === "together";
  const practicedCount = withFriend ? days.length : phase === "solo" ? soloDays.length : 0;

  useEffect(() => {
    const element = calendar.current;
    if (!element) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let visible = false;
    let timer: number | undefined;
    let index = 0;

    function advance() {
      const step = playback[index];
      setPhase(step.phase);
      index = (index + 1) % playback.length;
      timer = window.setTimeout(advance, step.duration);
    }

    function updatePlayback() {
      window.clearTimeout(timer);
      if (!visible || reducedMotion.matches) {
        setPhase("together");
        return;
      }
      index = 0;
      advance();
    }

    const threshold = 0.35;
    const observer = new IntersectionObserver(([entry]) => {
      const inView = entry.intersectionRatio >= threshold;
      if (visible === inView) return;
      visible = inView;
      updatePlayback();
    }, { threshold });
    observer.observe(element);
    reducedMotion.addEventListener("change", updatePlayback);

    return () => {
      observer.disconnect();
      reducedMotion.removeEventListener("change", updatePlayback);
      window.clearTimeout(timer);
    };
  }, []);

  return (
    <div ref={calendar} className={styles.calendar}>
      <div className={styles.scene}>
        <figure className={styles.panel} data-phase={phase}>
          <figcaption className={styles.caption}>
            <strong>Coding practice</strong>
            <span>4-week example</span>
          </figcaption>

          <div className={styles.phases} aria-hidden="true">
            <span data-active={!withFriend}>
              <UserRound size={16} strokeWidth={1.8} />
              On my own
            </span>
            <span data-active={withFriend}>
              <UsersRound size={16} strokeWidth={1.8} />
              With a friend
            </span>
          </div>

          <div className={styles.grid} aria-hidden="true">
            {weekdays.map((day) => (
              <span key={day}>
                {day[0]}
                <span className={styles.suffix}>{day.slice(1)}</span>
              </span>
            ))}
            {days.map(({ number, diagonal }) => (
              <span
                key={number}
                className={styles.day}
                data-done={withFriend || (phase === "solo" && soloDays.includes(number))}
                style={{ "--diagonal": diagonal } as CSSProperties}
              >
                <Check strokeWidth={2.6} />
              </span>
            ))}
          </div>

          <div className={styles.total}>
            <span aria-hidden="true">Days practiced</span>
            <span aria-hidden="true">
              <strong>{practicedCount}</strong> of {days.length}
            </span>
            <span className={styles.details}>
              On my own, {soloDays.length} of {days.length} days practiced. With a friend, all {days.length} days.
            </span>
          </div>
        </figure>
      </div>
    </div>
  );
}
