export const LEVELS = ['error', 'warn', 'info', 'debug'];
// Extra columns are keyed "@path.to.attr" for custom attributes and "#key" for key:value tags.
export const LABEL = { time: 'Time', status: 'Status', service: 'Service', host: 'Host', message: 'Message' };

export const value = (r, k) => k in LABEL ? r[k] : r.fields[k];
export const text = v => v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);

export function fieldsOf(r) {
  const out = {};
  const walk = (o, pre) => {
    for (const [k, v] of Object.entries(o)) {
      if (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length) walk(v, `${pre}${k}.`);
      else out[`@${pre}${k}`] = v;
    }
  };
  walk(r.attributes ?? {}, '');
  for (const t of r.tags) {
    const i = t.indexOf(':');
    if (i < 1) continue;
    const k = `#${t.slice(0, i)}`, v = t.slice(i + 1);
    out[k] = out[k] == null ? v : `${out[k]}, ${v}`;
  }
  return out;
}

export function sortValue(r, k) {
  if (k === 'status') return -LEVELS.indexOf(r.level);
  const v = value(r, k);
  if (Number.isFinite(v)) return v;
  const s = text(v).toLowerCase();
  return s === '' ? null : s;
}

// Missing values stay last in both directions; numbers order before strings when a field mixes them.
export function compareRows(a, b, key, dir) {
  const x = sortValue(a, key), y = sortValue(b, key);
  if (x === y) return 0;
  if (x === null) return 1;
  if (y === null) return -1;
  if (typeof x !== typeof y) return (typeof x === 'number' ? -1 : 1) * dir;
  return (x < y ? -1 : 1) * dir;
}
