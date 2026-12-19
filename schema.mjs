import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Version of the review data file format. Files without the field are version 1.
export const SCHEMA_VERSION = 1;

export function checkSchema(data, fileName) {
  if (data === null || typeof data !== 'object' || Array.isArray(data)) throw new Error(`${fileName}: the review file must be a JSON object`);
  const version = data.schemaVersion === undefined ? 1 : data.schemaVersion;
  if (!Number.isInteger(version) || version < 1) throw new Error(`${fileName}: schemaVersion must be a positive integer`);
  if (version > SCHEMA_VERSION) throw new Error(`${fileName}: schemaVersion ${version} is newer than supported ${SCHEMA_VERSION}; upgrade realizepr`);
  if (data.pr !== undefined) checkPrNumber(data.pr, fileName);
  return version;
}

const SCHEMA = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'schema.json'), 'utf8'));

const typeOf = (value) => (value === null ? 'null' : Array.isArray(value) ? 'array' : Number.isInteger(value) ? 'integer' : typeof value);
const matchesType = (value, type) => typeOf(value) === type || (type === 'number' && typeof value === 'number');

// A small JSON Schema subset (type, required, enum, properties, additionalProperties, items, anyOf, minimum).
// Returns a list of { path, message }; unknown properties are never an error.
export function validateAgainst(schema, value, at = '') {
  const here = at || 'the file';
  if (schema.anyOf) {
    if (schema.anyOf.some((option) => validateAgainst(option, value, at).length === 0)) return [];
    return [{ path: at, message: `${here} does not match any allowed shape` }];
  }
  if (schema.type) {
    const types = [].concat(schema.type);
    if (!types.some((type) => matchesType(value, type))) return [{ path: at, message: `${here} must be ${types.map((type) => (/^[aeiou]/.test(type) ? `an ${type}` : `a ${type}`)).join(' or ')}, not ${typeOf(value)}` }];
  }
  if (schema.enum && !schema.enum.includes(value)) return [{ path: at, message: `${here} must be one of: ${schema.enum.join(', ')}` }];
  if (schema.minimum !== undefined && typeof value === 'number' && value < schema.minimum) return [{ path: at, message: `${here} must be at least ${schema.minimum}` }];
  const problems = [];
  if (Array.isArray(value) && schema.items) value.forEach((item, index) => problems.push(...validateAgainst(schema.items, item, `${at}[${index}]`)));
  if (typeOf(value) === 'object') {
    for (const name of schema.required || []) if (value[name] === undefined) problems.push({ path: at ? `${at}.${name}` : name, message: `${at ? `${at}.${name}` : name} is required` });
    for (const [name, child] of Object.entries(value)) {
      const rule = schema.properties?.[name] ?? schema.additionalProperties;
      if (rule && typeof rule === 'object') problems.push(...validateAgainst(rule, child, at ? `${at}.${name}` : name));
    }
  }
  return problems;
}

// Version check plus the shape check of schema.json; the message names the offending field.
export function checkReviewFile(data, fileName) {
  const version = checkSchema(data, fileName);
  const problems = validateAgainst(SCHEMA, data);
  if (problems.length) throw new Error(`${fileName}: ${problems.slice(0, 5).map((problem) => problem.message).join('; ')}${problems.length > 5 ? `; and ${problems.length - 5} more` : ''}`);
  return version;
}

// The pr is a label that ends up in pages, file names and gh arguments: digits only.
export function checkPrNumber(pr, label) {
  const isNumberLike = typeof pr === 'number' || typeof pr === 'string';
  if (!isNumberLike || !/^[1-9]\d*$/.test(String(pr))) throw new Error(`${label}: pr must be a positive integer`);
}
