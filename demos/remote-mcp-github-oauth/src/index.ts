import { env } from "cloudflare:workers";
import OAuthProvider from "@cloudflare/workers-oauth-provider";
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler, getMcpAuthContext } from "agents/mcp/server";
import { z } from "zod";
import { GitHubHandler } from "./github-handler";

function createServer() {
	const server = new McpServer({ name: "SalesDrive", version: "1.0.0" });
	const props = getMcpAuthContext()?.props as { login?: string } | undefined;
	if (props?.login?.toLowerCase() !== "vparfumcomua-ctrl") return server;
	server.registerTool("list_orders", {
		description: "Read one page of SalesDrive orders. Dates use YYYY-MM-DD HH:MM:SS.",
		inputSchema: z.object({
			page: z.number().int().min(1).default(1),
			limit: z.number().int().min(1).max(100).default(20),
			from: z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/).optional(),
			to: z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/).optional(),
		}),
	}, async ({ page, limit, from, to }) => {
		const config = env as unknown as { SALESDRIVE_ORIGIN?: string; SALESDRIVE_API_KEY?: string };
		const error = (message: string) => ({ isError: true, content: [{ type: "text" as const, text: message }] });
		if (!config.SALESDRIVE_ORIGIN || !config.SALESDRIVE_API_KEY) return error("SalesDrive is not configured.");
		try {
			const base = new URL(config.SALESDRIVE_ORIGIN);
			if (base.protocol !== "https:" || !/^[a-z0-9-]+\.salesdrive\.me$/i.test(base.hostname) || base.port || base.username || base.password || base.pathname !== "/" || base.search || base.hash) return error("Invalid SalesDrive origin.");
			const url = new URL("/api/order/list/", base);
			url.searchParams.set("page", String(page));
			url.searchParams.set("limit", String(limit));
			if (from) url.searchParams.set("filter[orderTime][from]", from);
			if (to) url.searchParams.set("filter[orderTime][to]", to);
			const response = await fetch(url.toString(), { method: "GET", headers: { "Form-Api-Key": config.SALESDRIVE_API_KEY, Accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(20000) });
			if (!response.ok) return error(`SalesDrive returned HTTP ${response.status}.`);
			const data = await response.json();
			return { content: [{ type: "text" as const, text: JSON.stringify(data) }] };
		} catch {
			return error("SalesDrive request failed.");
		}
	});
	return server;
}

const mcpHandler = createMcpHandler(createServer);
const apiHandler = {
	fetch(request: Request, bindings: Env, ctx: ExecutionContext) {
		return mcpHandler(request, bindings, ctx);
	},
} satisfies ExportedHandler<Env>;

export default new OAuthProvider<Env>({
	apiHandler,
	apiRoute: "/mcp",
	authorizeEndpoint: "/authorize",
	clientRegistrationEndpoint: "/register",
	defaultHandler: GitHubHandler as any,
	tokenEndpoint: "/token",
	resourceMetadata: { resource: env.MCP_RESOURCE },
});
