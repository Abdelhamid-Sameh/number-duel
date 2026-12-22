import { useEffect, useState } from "react";
import { randomNumber, toAsciiDigits, type Options } from "../../shared/rules";
import { secureRandomInt } from "../../random";
import { useText } from "../i18n";
import { play } from "../sound";

type Mark = "" | "in" | "out";
const NO_MARKS: Mark[] = Array<Mark>(10).fill("");

/** Marks live only on this device, for one duel. */
function loadMarks(duelId: string): Mark[] {
  try {
    const stored = JSON.parse(sessionStorage.getItem("marks") ?? "null") as { duel: string; marks: Mark[] } | null;
    return stored?.duel === duelId ? stored.marks : NO_MARKS;
  } catch {
    return NO_MARKS;
  }
}

interface Slots {
  digits: string[];
  keep: boolean[];
  current: number;
}

const emptySlots = (n: number): Slots => ({
  digits: Array<string>(n).fill(""),
  keep: Array<boolean>(n).fill(false),
  current: 0,
});

function nextEmpty(digits: string[], from: number): number {
  for (let k = 0; k < digits.length; k++) {
    const i = (from + k) % digits.length;
    if (digits[i] === "") return i;
  }
  return Math.min(from, digits.length - 1);
}

interface Props {
  options: Options;
  /** Marks belong to one duel. Give the component a new `key` for a new duel. */
  duelId: string;
  /** Writing the secret: no Keep buttons, no marks, but a Random button. */
  secret: boolean;
  submitLabel: string;
  canSubmit: boolean;
  onSubmit: (value: string) => void;
  /** Goes up when a guess was accepted. Only then are the slots cleared, so a failed send loses nothing. */
  accepted: number;
}

/** Slots, digit board and marks. It never helps: no checks, hints or warnings (SPEC.md 7.2). */
export function NumberBuilder({ options, duelId, secret, submitLabel, canSubmit, onSubmit, accepted }: Props) {
  const text = useText();
  const [slots, setSlots] = useState<Slots>(() => emptySlots(options.digits));
  const [marks, setMarks] = useState<Mark[]>(() => loadMarks(duelId));
  const [seen, setSeen] = useState(accepted);

  if (accepted !== seen) {
    setSeen(accepted);
    const digits = slots.digits.map((d, i) => (slots.keep[i] ? d : ""));
    setSlots({ ...slots, digits, current: nextEmpty(digits, 0) });
  }

  const full = slots.digits.every((d) => d !== "");

  const write = (digit: string) => {
    play("write");
    setSlots((old) => {
      const digits = [...old.digits];
      const keep = [...old.keep];
      if (!options.duplicates) {
        const twin = digits.findIndex((d, i) => d === digit && i !== old.current);
        if (twin >= 0) {
          digits[twin] = "";
          keep[twin] = false;
        }
      }
      digits[old.current] = digit;
      return { digits, keep, current: nextEmpty(digits, old.current + 1) };
    });
  };
  const erase = () =>
    setSlots((old) => {
      const current = old.digits[old.current] === "" && old.current > 0 ? old.current - 1 : old.current;
      return {
        digits: old.digits.map((d, i) => (i === current ? "" : d)),
        keep: old.keep.map((k, i) => (i === current ? false : k)),
        current,
      };
    });
  const submit = () => {
    if (!full || !canSubmit) return;
    play("submit");
    onSubmit(slots.digits.join(""));
  };
  const mark = (digit: number, value: Mark) => {
    const next = marks.map((m, i) => (i === digit ? (m === value ? "" : value) : m));
    setMarks(next);
    sessionStorage.setItem("marks", JSON.stringify({ duel: duelId, marks: next }));
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (document.querySelector("dialog[open]")) return;
      const key = toAsciiDigits(event.key);
      if (/^[0-9]$/.test(key)) write(key);
      else if (event.key === "Backspace") {
        event.preventDefault();
        erase();
      } else if (event.key === "Enter" && !(event.target instanceof HTMLButtonElement)) submit();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  return (
    <section>
      <h2>{secret ? text.yourSecret : text.buildGuess}</h2>
      <div className="slots" dir="ltr">
        {slots.digits.map((digit, i) => (
          <div key={i}>
            <button
              className={`slot num ${i === slots.current ? "current" : ""}`}
              aria-label={text.position(i + 1, digit)}
              aria-current={i === slots.current}
              onClick={() => setSlots({ ...slots, current: i })}
            >
              <span key={digit} className="written">
                {digit}
              </span>
            </button>
            {!secret && (
              <button
                className="keep"
                aria-label={text.keepLabel(i + 1)}
                aria-pressed={slots.keep[i]}
                disabled={digit === ""}
                onClick={() => setSlots({ ...slots, keep: slots.keep.map((k, j) => (j === i ? !k : k)) })}
              >
                {text.keep}
              </button>
            )}
          </div>
        ))}
      </div>
      <div className="row">
        <button className="go" disabled={!full || !canSubmit} onClick={submit}>
          {submitLabel}
        </button>
        <button onClick={() => setSlots(emptySlots(options.digits))}>{text.clear}</button>
        {secret && (
          <button
            onClick={() =>
              setSlots({ ...emptySlots(options.digits), digits: [...randomNumber(options, secureRandomInt)] })
            }
          >
            {text.random}
          </button>
        )}
      </div>
      <div className="board" dir="ltr">
        {marks.map((m, digit) => (
          <div key={digit} className={secret ? "tile" : `tile ${m}`}>
            <button className="digit num" aria-label={text.write(String(digit))} onClick={() => write(String(digit))}>
              {digit}
              {!secret && m === "in" && (
                <svg viewBox="0 0 60 60" aria-hidden="true">
                  <path pathLength="1" d="M34 7C16 4 6 16 7 31s13 24 26 22 21-14 20-27S42 6 26 9" />
                </svg>
              )}
              {!secret && m === "out" && (
                <svg viewBox="0 0 60 60" aria-hidden="true">
                  <path pathLength="1" d="M10 47C24 36 38 23 51 12" />
                </svg>
              )}
            </button>
            {!secret && (
              <>
                <button
                  className="mark"
                  aria-label={text.markInLabel(String(digit))}
                  aria-pressed={m === "in"}
                  onClick={() => mark(digit, "in")}
                >
                  {text.markIn}
                </button>
                <button
                  className="mark cross"
                  aria-label={text.markOutLabel(String(digit))}
                  aria-pressed={m === "out"}
                  onClick={() => mark(digit, "out")}
                >
                  {text.markOut}
                </button>
              </>
            )}
          </div>
        ))}
      </div>
      {!secret && <p className="note">{text.marksNote}</p>}
    </section>
  );
}
