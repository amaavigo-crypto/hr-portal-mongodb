import React from 'react';

export interface PickPerson { id: string; name: string; departmentName?: string }

/** A list of people with tick boxes: click a person to tick them, click again to untick. Replaces the Ctrl-click multi-select box. */
export const PeoplePicker: React.FC<{
  people: PickPerson[];
  value: string[];
  onChange: (ids: string[]) => void;
  label?: string;
}> = ({ people, value, onChange, label = 'People' }) => {
  const on = new Set(value);
  const toggle = (id: string) => onChange(on.has(id) ? value.filter((x) => x !== id) : [...value, id]);
  return (
    <div role="group" aria-label={label} className="max-h-44 overflow-y-auto rounded-xl border border-slate-300 bg-white p-1">
      {people.length === 0 && <p className="px-2.5 py-2 text-sm text-slate-500">No people to pick.</p>}
      {people.map((u) => (
        <label key={u.id} className={`flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm text-slate-800 ${on.has(u.id) ? 'bg-violet-50' : 'hover:bg-slate-50'}`}>
          <input type="checkbox" checked={on.has(u.id)} onChange={() => toggle(u.id)} className="h-4 w-4 shrink-0 accent-[#6A3DE8]" />
          <span className="truncate">{u.name}{u.departmentName ? ` - ${u.departmentName}` : ''}</span>
        </label>
      ))}
      {value.length > 0 && <p className="border-t border-slate-100 px-2.5 pt-1.5 pb-1 text-xs text-slate-500">{value.length} selected</p>}
    </div>
  );
};
