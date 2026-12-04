// Registry of diff sources. A source turns one review data file into { meta, files }.
const sources = new Map();

// source.fetch({ repo, number, data }) -> { meta, files }; data is the review data file (or null).
export function registerSource(name, source) {
  if (typeof name !== 'string' || !name) throw new Error('registerSource: name must be a non-empty string');
  if (!source || typeof source.fetch !== 'function') throw new Error(`registerSource("${name}"): source.fetch must be a function`);
  sources.set(name, source);
}

export function getSource(name) {
  const source = sources.get(name);
  if (!source) throw new Error(`unknown source "${name}" (known: ${[...sources.keys()].sort().join(', ')})`);
  return source;
}
