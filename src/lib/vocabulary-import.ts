import { normalizeWord } from "@/lib/utils";
import { firstZodError, wordDraftSchema, type WordDraftValues } from "@/lib/validation";

export const MAX_IMPORT_BYTES = 1024 * 1024;
export const MAX_IMPORT_ROWS = 500;
export type Separator = "auto" | "," | ";" | "\t";
export type ImportRow = { line: number; draft: WordDraftValues };
export type Preview = { rows: ImportRow[]; duplicates: number; errors: string[] };

function detect(line: string): Exclude<Separator, "auto"> {
  let quoted = false;
  let found: Exclude<Separator, "auto"> = ",";
  for (const char of line) {
    if (char === '"') quoted = !quoted;
    if (quoted) continue;
    if (char === "\t") return char;
    if (char === ";") found = char;
  }
  return found;
}

/** One physical line per card. Support escaped quotes and separators inside quotes. */
function fields(line: string, separator: string): string[] | null {
  const values: string[] = [];
  let value = "";
  let state: "plain" | "quoted" | "closed" = "plain";
  for (let index = 0; index < line.length; index++) {
    const char = line[index];
    if (state === "quoted") {
      if (char !== '"') value += char;
      else if (line[index + 1] === '"') {
        value += '"';
        index++;
      } else state = "closed";
    } else if (char === separator) {
      values.push(value.trim());
      if (values.length > 3) return null;
      state = "plain";
      value = "";
    } else if (state === "closed") {
      if (char.trim()) return null;
    } else if (char === '"') {
      if (value.trim()) return null;
      state = "quoted";
    } else {
      value += char;
    }
  }
  if (state === "quoted") return null;
  values.push(value.trim());
  return values;
}

export function previewVocabulary(
  text: string,
  separator: Separator,
  skipHeader: boolean,
  existing: Iterable<string>,
): Preview {
  const output: Preview = { rows: [], duplicates: 0, errors: [] };
  if (new TextEncoder().encode(text).length > MAX_IMPORT_BYTES) {
    return { ...output, errors: ["Lista przekracza 1 MB. Podziel ją na mniejsze części."] };
  }
  const lines = text.replace(/^\uFEFF/, "").split(/\r\n|\n|\r/);
  const first = lines.findIndex((line) => line.trim());
  if (first < 0) return { ...output, errors: ["Wpisz przynajmniej jedno słowo."] };
  const delimiter = separator === "auto" ? detect(lines[first]) : separator;
  const seen = new Set(existing);
  let count = 0;
  for (let i = first + Number(skipHeader); i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    if (++count > MAX_IMPORT_ROWS) {
      return {
        rows: [],
        duplicates: 0,
        errors: [`Maksymalnie ${MAX_IMPORT_ROWS} wierszy na jeden import.`],
      };
    }
    const row = fields(lines[i], delimiter);
    const line = i + 1;
    if (!row || row.length < 2 || (row[3] && !row[2])) {
      output.errors.push(`Wiersz ${line} — sprawdź kolumny, separator i cudzysłowy.`);
      continue;
    }
    const parsed = wordDraftSchema.safeParse({
      originalWord: row[0],
      translation: row[1],
      exampleSentence: row[2] ?? "",
      exampleTranslation: row[3] ?? "",
      exampleSource: "",
      exampleAttribution: "",
      exampleType: "manual",
      exampleSourceUrl: "",
    });
    if (!parsed.success) {
      output.errors.push(`Wiersz ${line} — ${firstZodError(parsed.error)}`);
      continue;
    }
    const key = normalizeWord(parsed.data.originalWord);
    if (seen.has(key)) {
      output.duplicates++;
      continue;
    }
    seen.add(key);
    output.rows.push({ line, draft: parsed.data });
  }
  if (!count) output.errors.push("Brak słów pod nagłówkiem.");
  return output;
}
