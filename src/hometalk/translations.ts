export type Line = {
  id: string;
  manager: boolean;
  text: string;
  zh: string;
  voice: string;
  voiceUrl?: string;
  motion: string;
  face: string;
};
export type Talk = {
  id: string;
  actor: string;
  height?: string;
  title: string;
  zhTitle: string;
  lines: Line[];
};
export type Changes = Record<string, { text: string; zh: string }>;

const tables = ['HomeTalkCallPattern', 'HomeTalk'] as const;
export type Mapping = Record<(typeof tables)[number], { key: string; fields: Record<string, string[]> }>;

const invalid = 'JSON 格式不正确';
const mismatch = 'JSON 与当前对话不匹配';

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

// The call pattern and the conversation have separate business keys. Each field
// maps to one editor line, but managerText and choiceText share that line.
function mappedTables(talk: Talk, mapping: Mapping) {
  const lines = new Map(talk.lines.map((line) => [line.id, line]));
  if (
    lines.size !== talk.lines.length ||
    mapping?.HomeTalk?.key !== 'bk1:' + JSON.stringify([['homeTalkId', talk.id]])
  ) {
    throw new Error(mismatch);
  }
  const result = tables.map((table) => {
    if (!mapping[table]?.key || !mapping[table].fields) throw new Error(mismatch);
    const { key, fields } = mapping[table];
    const columns = new Map<string, Line>();
    for (const [id, names] of Object.entries(fields)) {
      const line = lines.get(id);
      if (!line || !names.length) throw new Error(mismatch);
      lines.delete(id);
      for (const name of names) {
        if (columns.has(name)) throw new Error(mismatch);
        columns.set(name, line);
      }
    }
    return { table, key, columns };
  });
  if (lines.size) throw new Error(mismatch);
  return result;
}

function translation(line: Line, value: string) {
  const text = value.replace(/\r\n?/g, '\n');
  // Older exports filled untranslated fields with the Japanese source.
  if (!text.trim() || text.trim() === line.text.replace(/\r\n?/g, '\n').trim()) return '';
  // Translators can spell out the title. Legacy files may retain the source token.
  if (text.split('{user}').length > line.text.split('{user}').length) {
    throw new Error('译文中的经纪人姓名占位符与原文不一致');
  }
  return text;
}

export function exportTranslations(talk: Talk, mapping: Mapping, changes: Changes): string {
  const data = mappedTables(talk, mapping).map(({ table, key, columns }) => {
    const row = Object.fromEntries(
      Array.from(columns, ([field, line]) => {
        const change = changes[line.id];
        if (change && change.text !== line.text) throw new Error(mismatch);
        return [field, translation(line, change?.zh ?? '')];
      })
    );
    return [table, { [key]: row }];
  });
  return JSON.stringify(Object.fromEntries(data), null, 2);
}

export function importTranslations(talk: Talk, mapping: Mapping, raw: string): Changes {
  let data: unknown;
  try {
    data = JSON.parse(raw.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error(invalid);
  }
  if (!isRecord(data)) throw new Error(invalid);

  // Website exports wrap the tables. Translation project files contain one
  // table directly and can include every conversation in the collection.
  const root = data;
  const wrapped = tables.some((table) => table in root);
  if (wrapped && Object.keys(root).some((key) => !tables.some((table) => key === table)))
    throw new Error(invalid);
  const changes: Changes = {};
  for (const { table, key, columns } of mappedTables(talk, mapping)) {
    if (wrapped ? !(table in root) : !(key in root)) continue;
    const records = wrapped ? root[table] : root;
    if (
      !isRecord(records) ||
      Object.entries(records).some(([id, row]) => !id.startsWith('bk1:') || !isRecord(row))
    ) {
      throw new Error(invalid);
    }
    if (!(key in records)) throw new Error(mismatch);
    const row = records[key];
    if (!isRecord(row)) throw new Error(invalid);
    let matched = false;
    for (const [field, value] of Object.entries(row)) {
      if (typeof value !== 'string') throw new Error(invalid);
      if (table === 'HomeTalk' && (field === 'title' || field === 'displayConditionDescription')) continue;
      const line = columns.get(field);
      if (!line) throw new Error(mismatch);
      const zh = translation(line, value);
      const previous = changes[line.id]?.zh;
      if (previous && zh && previous !== zh) throw new Error('同一行的译文存在冲突');
      changes[line.id] = { text: line.text, zh: previous || zh };
      matched = true;
    }
    if (!matched) throw new Error(mismatch);
  }
  if (!Object.keys(changes).length) throw new Error(mismatch);
  return changes;
}
