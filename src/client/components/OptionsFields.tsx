import type { Options } from "../../shared/rules";
import { useText } from "../i18n";

export function OptionsFields({ options, onChange }: { options: Options; onChange: (options: Options) => void }) {
  const text = useText();
  return (
    <fieldset className="options">
      <legend>{text.digits}</legend>
      {([4, 5] as const).map((n) => (
        <label key={n}>
          <input
            type="radio"
            name="digits"
            checked={options.digits === n}
            onChange={() => onChange({ ...options, digits: n })}
          />
          {text.digitCount(n)}
        </label>
      ))}
      <label>
        <input
          type="checkbox"
          checked={options.duplicates}
          onChange={(event) => onChange({ ...options, duplicates: event.target.checked })}
        />
        {text.duplicates}
      </label>
    </fieldset>
  );
}
