"use client";

import { Check, UserRound, UsersRound } from "lucide-react";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { useState } from "react";
import styles from "./practice-calendar.module.css";

const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
// B = practiced in both examples, A = added with a friend, N = missed in both.
const days = ["ABAANAA", "AAABAAA", "AAAAANA", "AABAAAA"].join("").split("");
const options = [
  { value: "solo", label: "On my own", Icon: UserRound },
  { value: "together", label: "With a friend", Icon: UsersRound },
] as const;

export default function PracticeCalendar() {
  const [mode, setMode] = useState("together");
  const solo = mode === "solo";
  const practiced = days.map((day) => (solo ? day === "B" : day !== "N"));
  const count = practiced.filter(Boolean).length;
  // The shorter list conveys every date without reading out all 28 cells.
  const dates = days.flatMap((day, index) => (day === (solo ? "B" : "N") ? [index + 1] : []));

  return (
    <div className={styles.calendar}>
      <div className={styles.scene}>
        <figure className={styles.panel}>
          <figcaption className={styles.caption}>
            <strong>Coding practice</strong>
            <span>4-week example</span>
          </figcaption>

          <SegmentedControl
            label="Compare practice days"
            className={styles.choices}
            layout="fill"
            value={mode}
            onChange={setMode}
          >
            {options.map(({ value, label, Icon }) => (
              <SegmentedControlItem
                key={value}
                value={value}
                label={label}
                icon={<Icon size={16} strokeWidth={1.8} aria-hidden />}
              />
            ))}
          </SegmentedControl>

          <div className={styles.grid} aria-hidden="true">
            {weekdays.map((day) => (
              <span key={day}>
                {day[0]}
                <span className={styles.suffix}>{day.slice(1)}</span>
              </span>
            ))}
            {practiced.map((done, index) => (
              <span key={index} className={styles.day} data-done={done}>
                <Check strokeWidth={2.6} />
              </span>
            ))}
          </div>

          <output className={styles.total} aria-live="polite" aria-atomic="true">
            <span>Days practiced</span>
            <span>
              <strong>{count}</strong> of {days.length}
            </span>
            <span className={styles.details}>
              {solo ? "Practiced on" : "Missed"} days {dates.join(", ")}.
            </span>
          </output>
        </figure>
      </div>
    </div>
  );
}
