/** Explicit local-service configuration, never a global HTTP/TLS bypass. */
export function normalizeLocalEndpoint(value: string): string {
  const url = new URL(value);
  if (url.username || url.password || url.search || url.hash) throw new Error("本地服务地址不能含凭据、查询或片段。");
  const host = url.hostname.toLowerCase();
  const parts = host.split(".").map(Number);
  const privateIPv4 = parts.length === 4 && parts.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)
    && (parts[0] === 127 || parts[0] === 10 || parts[0] === 192 && parts[1] === 168 || parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31);
  const local = ["localhost", "host.docker.internal", "[::1]"].includes(host) || privateIPv4;
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) throw new Error("HTTP本地服务仅允许回环、Docker宿主入口或明确私网IP；其他服务必须使用可信HTTPS。");
  return url.toString().replace(/\/+$/u, "");
}
