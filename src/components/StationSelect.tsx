import stations from "../asr-stations.json";
import { useLanguage } from "../language";

export function StationSelect({ id, label, value, onChange, disabled, help }: {
  id: string;
  label: string;
  value: string;
  onChange: (station: string) => void;
  disabled?: boolean;
  help?: string;
}) {
  const { tr } = useLanguage();
  return (
    <div className="field-group">
      <label htmlFor={id}>{label}</label>
      <select id={id} className="field-select" required disabled={disabled} value={value}
        onChange={(event) => onChange(event.target.value)} aria-describedby={help ? id + "-help" : undefined}>
        {Object.entries(stations).map(([name, telugu]) => (
          <option key={name} value={name}>{tr(name, telugu)}</option>
        ))}
      </select>
      {help && <small id={id + "-help"}>{help}</small>}
    </div>
  );
}
