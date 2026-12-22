export const DEFAULT_ADDRESS = "http://127.0.0.1:8317";

/** Accept the root, /v1 or /backend-api, including under a reverse proxy prefix. */
export function serverRoot(address: string): string | undefined {
	const raw = address.trim();
	if (!raw || /[?#\\\s]/.test(raw) || raw.startsWith("/")) return undefined;
	const url = URL.parse(raw.includes("://") ? raw : `http://${raw}`);
	if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password) return undefined;
	const path = url.pathname
		.replace(/\/{2,}/g, "/")
		.replace(/\/$/, "")
		.replace(/\/(v1|backend-api)$/, "");
	return url.origin + path;
}
