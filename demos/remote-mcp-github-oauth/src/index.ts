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
  server.registerTool("read_salesdrive", {
		description: "Read a documented SalesDrive resource. Only read endpoints are allowed. Use list_orders for orders.",
		inputSchema: z.object({
			resource: z.enum(["products", "product-categories", "currencies", "payment-methods", "shipping-methods", "statuses", "payments", "caller-info", "invoices", "sales-invoices", "cash-orders", "stock-movements", "acts", "contracts", "receipts", "purchase-orders", "messengers", "upsell"]),
			page: z.number().int().min(1).optional(),
			limit: z.number().int().min(1).max(100).optional(),
			parameters: z.array(z.object({ name: z.string().max(80), value: z.string().max(200) })).max(20).optional(),
		}),
	}, async ({ resource, page, limit, parameters }) => {
		const config = env as unknown as { SALESDRIVE_ORIGIN: string; SALESDRIVE_API_KEY: string };
		const error = (message: string) => ({ isError: true, content: [{ type: "text" as const, text: message }] });
		if (!config.SALESDRIVE_ORIGIN || !config.SALESDRIVE_API_KEY) return error("SalesDrive is not configured.");
		let stage = "setup";
		try {
			const base = new URL(config.SALESDRIVE_ORIGIN);
			if (base.href !== "https://likeparfum.salesdrive.me/") return error("Invalid SalesDrive origin.");
			const path = resource === "caller-info" ? "/api/calls/caller-info" : resource === "upsell" ? "/api/reports/upsell" : "/api/" + resource;
			const url = new URL(path, base);
			if (page !== undefined) url.searchParams.set("page", String(page));
			if (limit !== undefined) url.searchParams.set("limit", String(limit));
			for (const param of parameters ?? []) {
				if (!/^(filter(?:\[[A-Za-z0-9_]*\]){1,3}|statusId\[\]|phone)$/.test(param.name)) return error("Unsupported query parameter.");
				url.searchParams.append(param.name, param.value);
			}
stage = "fetch";
			      stage = "headers"; const headers = new Headers({ "X-Api-Key": config.SALESDRIVE_API_KEY, Accept: "application/json" }); stage = "signal"; const signal = AbortSignal.timeout(20000); stage = "fetch"; const response = await fetch(url.toString(), { method: "GET", headers, redirect: "manual", signal });
			if (!response.ok) return error(`SalesDrive returned HTTP ${response.status}.`);
stage = "parse";
			const data = await response.json();
			return { content: [{ type: "text" as const, text: JSON.stringify(data) }] };
		} catch (e) {
			return error(`SalesDrive request failed at ${stage} (${e instanceof Error && ["TypeError", "AbortError", "SyntaxError"].includes(e.name) ? e.name : "Other"}).`);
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
