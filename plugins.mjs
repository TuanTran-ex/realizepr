// Plugin loading. A plugin is a module exporting register({ registerSource, onBuilt, parseDiff }).
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { registerSource } from './sources.mjs';

const builtListeners = [];

export function onBuilt(listener) { builtListeners.push(listener); }

export function runBuiltListeners(entries, context) {
  for (const listener of builtListeners) {
    try { listener(entries, context); }
    catch (error) { console.error(`! plugin onBuilt: ${error.message}`); }
  }
}

// A package name is resolved from the project, not from where realizepr is installed.
function resolvePackage(projectRoot, name) {
  const projectRequire = createRequire(path.join(projectRoot, 'realizepr.config.json'));
  try { return projectRequire.resolve(name); }
  catch (error) {
    // packages that only declare an "import" condition cannot be resolved by require
    for (const modulesDir of projectRequire.resolve.paths(name) || []) {
      const packageDir = path.join(modulesDir, name);
      if (!fs.existsSync(path.join(packageDir, 'package.json'))) continue;
      const exportsField = JSON.parse(fs.readFileSync(path.join(packageDir, 'package.json'), 'utf8')).exports;
      const rootExport = exportsField?.['.'] ?? exportsField;
      const target = typeof rootExport === 'string' ? rootExport : rootExport?.import ?? rootExport?.default;
      if (typeof target === 'string') return path.join(packageDir, target);
    }
    throw error;
  }
}

export async function loadPlugins(config, extras = {}) {
  for (const entry of config.plugins || []) {
    try {
      const isPath = entry.startsWith('.') || path.isAbsolute(entry);
      const file = isPath ? path.resolve(config.projectRoot, entry) : resolvePackage(config.projectRoot, entry);
      const loaded = await import(pathToFileURL(file).href);
      if (typeof loaded.register !== 'function') throw new Error('module does not export register()');
      loaded.register({ registerSource, onBuilt, ...extras });
    } catch (error) {
      console.error(`plugin "${entry}": ${error.message.split('\n')[0]}`);
      process.exit(1);
    }
  }
}
