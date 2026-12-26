type ToggleProps = { label: string; on: boolean; disabled?: boolean; onChange: (on: boolean) => void };

export const Toggle = ({ label, on, disabled, onChange }: ToggleProps) => (
  <button
    type="button"
    role="switch"
    aria-checked={on}
    aria-label={label}
    disabled={disabled}
    onClick={() => onChange(!on)}
    className="toggle"
  />
);
