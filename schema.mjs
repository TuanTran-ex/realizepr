// Version of the review data file format. Files without the field are version 1.
export const SCHEMA_VERSION = 1;

export function checkSchema(data, fileName) {
  const version = data.schemaVersion === undefined ? 1 : data.schemaVersion;
  if (!Number.isInteger(version) || version < 1) throw new Error(`${fileName}: schemaVersion must be a positive integer`);
  if (version > SCHEMA_VERSION) throw new Error(`${fileName}: schemaVersion ${version} is newer than supported ${SCHEMA_VERSION}; upgrade realizepr`);
  if (data.pr !== undefined) checkPrNumber(data.pr, fileName);
  return version;
}

// The pr is a label that ends up in pages, file names and gh arguments: digits only.
export function checkPrNumber(pr, label) {
  const isNumberLike = typeof pr === 'number' || typeof pr === 'string';
  if (!isNumberLike || !/^[1-9]\d*$/.test(String(pr))) throw new Error(`${label}: pr must be a positive integer`);
}
