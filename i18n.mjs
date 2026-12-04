// UI strings. English is the base; a language overlays it. Missing keys fall back to English.
// Add a language: copy locales/en.json to <localesDir>/<code>.json (default .realizepr/locales/) and translate the values.
import fs from 'node:fs';
import path from 'node:path';

const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };

export function loadStrings(config) {
  const base = readJson(path.join(config.toolRoot, 'locales', 'en.json')) || {};
  if (config.language === 'en') return base;
  const overlay = readJson(path.join(config.localesDir, `${config.language}.json`)) || readJson(path.join(config.toolRoot, 'locales', `${config.language}.json`));
  if (!overlay) { console.error(`realizepr: no locale "${config.language}" (looked in ${config.localesDir} and the built-in locales); using English.`); return base; }
  return { ...base, ...overlay };
}

export function makeT(strings) {
  return (key, vars = {}) => {
    let text = strings[key] ?? key;
    if (typeof text !== 'string') return text;
    for (const [name, value] of Object.entries(vars)) text = text.split(`{${name}}`).join(String(value));
    return text;
  };
}

// strings the browser needs (keys starting "c.")
export const clientStrings = (strings) => Object.fromEntries(Object.entries(strings).filter(([key]) => key.startsWith('c.')));
