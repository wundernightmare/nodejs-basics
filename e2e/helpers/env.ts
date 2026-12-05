/** Environment overrides target another stack; spawned admin listeners use IPv4 loopback. */
export const API_URL = process.env["API_URL"] ?? "http://localhost:3000";
export const API_ADMIN_URL = process.env["API_ADMIN_URL"] ?? "http://127.0.0.1:9091";
export const WORKER_ADMIN_URL = process.env["WORKER_ADMIN_URL"] ?? "http://127.0.0.1:9093";
