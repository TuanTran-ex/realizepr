// Origin check for the chat endpoint: same-machine origins on the serving port, plus configured extras.
export function isAllowedOrigin(origin, port, allowedOrigins = []) {
  if (!origin) return true;
  return [`http://127.0.0.1:${port}`, `http://localhost:${port}`, ...allowedOrigins].includes(origin);
}
