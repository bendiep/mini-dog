import { LEVELS } from './columns.js';

const TEXT_FIELDS = ['id', 'time', 'status', 'service', 'host', 'message'];
const RANGES = new Set(['now-15m', 'now-1h', 'now-4h', 'now-1d', 'now-2d', 'now-7d', 'now-15d']);
const LIMITS = new Set([100, 250, 500, 1000]);
const CSV_FIELDS = ['time', 'status', 'service', 'host', 'message', 'tags', 'attributes', 'id'];
const CSV_META = ['mini_dog_version', 'mini_dog_query', 'mini_dog_from', 'mini_dog_to', 'mini_dog_limit', 'mini_dog_hide'];

export function parseLogFile(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('The selected file is not valid JSON.');
  }
  const legacy = Array.isArray(data);
  const logs = legacy ? data : data?.logs;
  const search = legacy ? null : data?.search;
  if (!legacy && data?.version !== 1) throw new Error('This mini dog export version is not supported.');
  if (!Array.isArray(logs)) throw new Error('Expected logs exported by mini dog.');
  if (search !== null && !validSearch(search)) throw new Error('The saved search settings are invalid.');

  return {
    search: cleanSearch(search),
    logs: cleanLogs(logs),
  };
}

export function formatCsvLogFile(logs, search) {
  logs = cleanLogs(logs);
  if (search !== null && !validSearch(search)) throw new Error('The saved search settings are invalid.');
  const meta = ['1', search?.query ?? '', search?.from ?? '', search?.to ?? '', search?.limit ?? '', search?.hide?.join(' ') ?? ''];
  return '\uFEFF' + [[...CSV_FIELDS, ...CSV_META].join(','),
    ...logs.map(log => [...CSV_FIELDS.map(key => csvCell(log[key])), ...meta.map(csvCell)].join(','))].join('\r\n');
}

export function parseCsvLogFile(text) {
  const [header, ...data] = csvRows(text.replace(/^\uFEFF/, ''));
  if (!header) throw new Error('The selected CSV file is empty.');
  const columns = Object.fromEntries(header.map((name, i) => [name, i]));
  if (CSV_FIELDS.some(name => columns[name] === undefined)) throw new Error('Expected CSV columns exported by mini dog.');

  const meta = Object.fromEntries(['version', 'query', 'from', 'to', 'limit', 'hide']
    .map(name => [name, columns[`mini_dog_${name}`] ?? columns[`minidog_${name}`]]));
  const modern = meta.version !== undefined;
  const rows = data.filter(row => row.some(cell => cell !== ''));
  const logs = rows.map((row, i) => {
    try {
      const tags = modern ? JSON.parse(row[columns.tags]) : row[columns.tags].split(/\s+/).filter(Boolean);
      return Object.fromEntries([...TEXT_FIELDS, 'tags', 'attributes'].map(key => {
        if (key === 'tags') return [key, tags];
        if (key === 'attributes') return [key, JSON.parse(row[columns.attributes])];
        return [key, decodeCsvCell(row[columns[key]] ?? '')];
      }));
    } catch {
      throw new Error(`Log ${i + 1} contains invalid CSV data.`);
    }
  });

  let search = null;
  if (modern && rows.length) {
    const row = rows[0];
    if (row[meta.version] !== '1') throw new Error('This mini dog CSV version is not supported.');
    if (row[meta.from]) {
      search = {
        query: decodeCsvCell(row[meta.query]),
        from: decodeCsvCell(row[meta.from]),
        ...(row[meta.to] ? { to: decodeCsvCell(row[meta.to]) } : {}),
        limit: Number(row[meta.limit]),
        ...(row[meta.hide] ? { hide: row[meta.hide].split(' ') } : {}),
      };
    }
  }
  if (search && !validSearch(search)) throw new Error('The saved search settings are invalid.');
  return { search: cleanSearch(search), logs: cleanLogs(logs) };
}

function cleanLogs(logs) {
  return logs.map((log, i) => {
    const valid = log && typeof log === 'object' && !Array.isArray(log)
      && TEXT_FIELDS.every(key => typeof log[key] === 'string')
      && Array.isArray(log.tags) && log.tags.every(tag => typeof tag === 'string')
      && log.attributes && typeof log.attributes === 'object' && !Array.isArray(log.attributes);
    if (!valid) throw new Error(`Log ${i + 1} does not have the full mini dog structure.`);
    return Object.fromEntries([...TEXT_FIELDS, 'tags', 'attributes'].map(key => [key, log[key]]));
  });
}

const cleanSearch = search => search && ({
  query: search.query,
  from: search.from,
  ...(search.to ? { to: search.to } : {}),
  limit: search.limit,
  ...(search.hide?.length ? { hide: search.hide } : {}),
});

function validSearch(search) {
  if (!search || typeof search !== 'object' || Array.isArray(search)
    || typeof search.query !== 'string' || !LIMITS.has(search.limit)) return false;
  if (search.hide !== undefined && !(Array.isArray(search.hide) && search.hide.every(l => LEVELS.includes(l)))) return false;
  if (search.to === undefined) return RANGES.has(search.from);
  if (typeof search.from !== 'string' || typeof search.to !== 'string') return false;
  const from = Date.parse(search.from), to = Date.parse(search.to);
  return Number.isFinite(from) && Number.isFinite(to) && from < to;
}

function csvCell(value) {
  let text = typeof value === 'string' ? value : JSON.stringify(value);
  // Prevent spreadsheet formulas while keeping the transformation reversible on import.
  if (/^'*[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

function decodeCsvCell(text) {
  return /^'+[=+\-@\t\r]/.test(text) ? text.slice(1) : text;
}

function csvRows(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"' && !cell) quoted = true;
    else if (char === ',') { row.push(cell); cell = ''; }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += char;
  }
  if (quoted) throw new Error('The selected CSV file has an unclosed quoted value.');
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
