import styles from "./streak-flame.module.css";

export default function StreakFlame() {
  return (
    <canvas className={styles.canvas} aria-hidden="true" width={640} height={640} />
  );
}
