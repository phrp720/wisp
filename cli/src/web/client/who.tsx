import { type Starter, startedBy, type WhoChoice, whoChoices as choicesOf } from "../../core/text/who.js";
import { when } from "./format.js";

export { type Starter, startedBy, type WhoChoice };

export function whoChoices(items: Starter[], format: (iso: string) => string = when): WhoChoice[] {
  return choicesOf(items, format);
}

export function WhoPicker({ choices, value, change }: { choices: WhoChoice[]; value: string; change: (value: string) => void }) {
  if (choices.length <= 2 && !value) return null;
  const known = choices.some((choice) => choice.value === value);
  return (
    <select className="who-picker" aria-label="Started by" title="Started by" value={known ? value : ""} onChange={(event) => change(event.target.value)}>
      {choices.map((choice) => (
        <option key={choice.value} value={choice.value}>
          {`${choice.nested ? "   " : ""}${choice.label} (${choice.count})`}
        </option>
      ))}
    </select>
  );
}
