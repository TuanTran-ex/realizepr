// Origin check for the chat endpoint: same-machine origins on the serving port, plus configured extras.
export function isAllowedOrigin(origin, port, allowedOrigins = []) {
  if (!origin) return true;
  // browsers send a lower-case origin without a path, so configured values are brought to the same form
  const configured = allowedOrigins.flatMap((entry) => { try { return [new URL(entry).origin]; } catch { return []; } });
  return [`http://127.0.0.1:${port}`, `http://localhost:${port}`, ...configured.filter((entry) => entry !== 'null')].includes(origin);
}

// Host check for every request. A web page that points its own domain at 127.0.0.1 (DNS rebinding) sends that
// domain as Host, so only local names and the hosts of configured origins are answered.
export function isAllowedHost(host, port, allowedOrigins = []) {
  if (!host) return false;
  const configured = allowedOrigins.flatMap((origin) => { try { return [new URL(origin).host]; } catch { return []; } });
  return [`127.0.0.1:${port}`, `localhost:${port}`, ...configured].includes(host.toLowerCase());
}
