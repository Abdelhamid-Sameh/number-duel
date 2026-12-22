import { useEffect, useEffectEvent, useState } from "react";
import { TURN_TIME } from "../../shared/constants";
import { useText } from "../i18n";

interface Props {
  /** Server time at which the turn ends. */
  deadline: number;
  clockOffset: number;
  onTimeUp: () => void;
}

const REPEAT_TIME_UP = 3000;

export function Countdown({ deadline, clockOffset, onTimeUp }: Props) {
  const text = useText();
  const [now, setNow] = useState(() => Date.now());
  const timeUp = useEffectEvent(onTimeUp);
  // Network delay can make the clocks differ by a moment, so never show more than a full turn.
  const seconds = Math.min(TURN_TIME / 1000, Math.max(0, Math.ceil((deadline - now - clockOffset) / 1000)));

  useEffect(() => {
    let lastSent = 0;
    const timer = setInterval(() => {
      const time = Date.now();
      setNow(time);
      // Repeats, because the server ignores it if its own clock is slightly behind.
      if (time + clockOffset > deadline + 200 && time - lastSent > REPEAT_TIME_UP) {
        lastSent = time;
        timeUp();
      }
    }, 250);
    return () => clearInterval(timer);
  }, [deadline, clockOffset]);

  return (
    <>
      <span className={`countdown ${seconds <= 10 ? "hurry" : ""}`} role="timer" aria-label={text.timeLeft}>
        {text.seconds(seconds)}
      </span>
      <span className="visually-hidden" role="status">
        {seconds <= 10 && seconds > 0 ? text.timeWarning : ""}
      </span>
    </>
  );
}
