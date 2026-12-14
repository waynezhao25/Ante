import Image from "next/image";
import { Button } from "@astryxdesign/core/Button";
import { Collapsible, CollapsibleGroup } from "@astryxdesign/core/Collapsible";
import { ArrowUpRight } from "lucide-react";
import Brand from "../components/brand";
import checkIns from "./check-ins.webp";
import { pactIdeas } from "./ideas";
import { LandingLink } from "./landing-motion";
import PracticeCalendar from "./practice-calendar";
import StreakFlame from "./streak-flame";
import styles from "./landing.module.css";

const steps = [
  [
    "Make a pact",
    "Choose a habit, set your schedule and invite a friend with a link or a four-digit code.",
  ],
  [
    "Show your work",
    "Take a photo or record a time-lapse. Share it with your pact before the day ends.",
  ],
  [
    "Keep each other going",
    "Check in on your friends, review their progress and see your streaks grow.",
  ],
];

const questions = [
  [
    "Do we have to check in every day?",
    "You choose the schedule. You can check in every day, every other day or one to three times a week. A pact can last anywhere from one day to a year.",
  ],
  [
    "What counts as proof?",
    "Agree on what to show when you make your pact. A photo of your finished run, a time-lapse of guitar practice or a screen recording of your code can all work.",
  ],
  [
    "Who can see my check-ins?",
    "Your pact members can see the photos and videos you share with the group. If you choose to publish a check-in on your profile, anyone with the link can see that post.",
  ],
  [
    "How does review work?",
    "An automatic check can approve your proof. If it needs a closer look, a friend in your pact can review it. They have 24 hours after the daily cutoff to do so.",
  ],
  [
    "What if I miss a day?",
    "If you don’t submit proof before midnight in your pact’s time zone, the day is marked missed and your streak resets. You can start a new streak on your next scheduled day.",
  ],
];

function JoinPact() {
  return (
    <Button
      variant="primary"
      size="lg"
      className={styles.join}
      href="/?flow=join"
      label="Join a pact"
    />
  );
}

export default function Landing() {
  return (
    <>
      <section className={styles.hero} aria-labelledby="hero-title">
        <div className={styles.intro}>
          <h1 id="hero-title">
            Bet on your
            <br />
            next streak.
          </h1>
          <p>
            Pick a habit with a friend and agree on a schedule. Check in with a photo or a
            time‑lapse.
          </p>
          <JoinPact />
        </div>
        <div className={styles.art}>
          <StreakFlame />
        </div>
      </section>

      <section className={styles.how} id="how-it-works" aria-labelledby="how-title">
        <div>
          <h2 id="how-title">How it works</h2>
          <ol className={styles.steps}>
            {steps.map(([title, description]) => (
              <li key={title}>
                <h3>{title}</h3>
                <p>{description}</p>
              </li>
            ))}
          </ol>
        </div>
        <PracticeCalendar />
      </section>

      <section className={styles.ideas} id="pact-ideas" aria-labelledby="ideas-title">
        <h2 id="ideas-title">Pact ideas</h2>
        <p>Choose a starting point, then make it your own.</p>
        <div className={styles.photos}>
          {pactIdeas.map(({ slug, activity }) => (
            <LandingLink key={slug} href={`/?flow=create&idea=${slug}`}>
              <div className={styles.photo}>
                <Image src={checkIns} alt="" unoptimized />
                <span>
                  <ArrowUpRight size={20} aria-hidden />
                </span>
              </div>
              {activity}
            </LandingLink>
          ))}
        </div>
      </section>

      <section className={styles.faq} id="faq" aria-labelledby="faq-title">
        <h2 id="faq-title">
          Frequently asked
          <br />
          questions
        </h2>
        <CollapsibleGroup type="multiple" hasDividers density="spacious">
          {questions.map(([question, answer]) => (
            <Collapsible key={question} value={question} trigger={question}>
              <p>{answer}</p>
            </Collapsible>
          ))}
        </CollapsibleGroup>
      </section>
      <footer className={styles.footer}>
        <Brand />
        <JoinPact />
      </footer>
    </>
  );
}
