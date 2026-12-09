export interface ExampleOption {
  readonly id: string;
  readonly title: string;
}

export interface ExamplePickerProps {
  readonly options: readonly ExampleOption[];
  /** The selected id, or null for none (the editors hold the reader's own text). */
  readonly selected: string | null;
  readonly onSelect: (id: string) => void;
}

/** A select over a view's examples. */
export function ExamplePicker({ options, selected, onSelect }: ExamplePickerProps) {
  return (
    <label className="picker">
      Example{" "}
      <select value={selected ?? ""} onChange={(e) => onSelect(e.target.value)}>
        <option value="" disabled>
          choose an example
        </option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.id}: {o.title}
          </option>
        ))}
      </select>
    </label>
  );
}
