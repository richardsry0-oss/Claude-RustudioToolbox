import { createMcpHandler } from "agents/mcp/server";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

interface Env {
  ENABLE_RUSTUDIO_IMPORT?: string;
  CLIENT_AUTH_TOKEN?: string;
  RUSTUDIO_MCP_URL?: string;
  RUSTUDIO_MCP_BEARER_TOKEN?: string;
}

const categories = [
  "Model",
  "Audio",
  "Decal",
  "Plugin",
  "MeshPart",
  "Video",
  "FontFamily",
] as const;

type JsonRpcMessage = {
  jsonrpc?: string;
  id?: string | number;
  result?: unknown;
  error?: { code?: number; message?: string };
};

function constantTimeEqual(left: string, right: string): boolean {
  const a = new TextEncoder().encode(left);
  const b = new TextEncoder().encode(right);
  let difference = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i++) {
    difference |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return difference === 0;
}

async function readRpcResponse(response: Response): Promise<JsonRpcMessage> {
  const body = await response.text();
  if (!response.ok) {
    throw new Error(`RuStudio MCP returned HTTP ${response.status}: ${body.slice(0, 500)}`);
  }

  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("text/event-stream")) {
    const dataLine = body.split("\n").find((line) => line.startsWith("data:"));
    if (!dataLine) throw new Error("RuStudio MCP returned an empty event stream.");
    return JSON.parse(dataLine.slice(5).trim()) as JsonRpcMessage;
  }

  return JSON.parse(body) as JsonRpcMessage;
}

async function callRuStudioImport(
  env: Env,
  assetId: number,
  parent?: string,
  name?: string,
): Promise<string> {
  const endpoint = env.RUSTUDIO_MCP_URL;
  if (!endpoint) throw new Error("RUSTUDIO_MCP_URL is not configured.");

  const headers = new Headers({ "content-type": "application/json", accept: "application/json, text/event-stream" });
  if (env.RUSTUDIO_MCP_BEARER_TOKEN) {
    headers.set("authorization", `Bearer ${env.RUSTUDIO_MCP_BEARER_TOKEN}`);
  }

  let requestId = 1;
  const postRpc = async (message: Record<string, unknown>, sessionId?: string) => {
    const requestHeaders = new Headers(headers);
    if (sessionId) requestHeaders.set("mcp-session-id", sessionId);
    const response = await fetch(endpoint, {
      method: "POST",
      headers: requestHeaders,
      body: JSON.stringify(message),
    });
    return { response, payload: await readRpcResponse(response) };
  };

  const init = await postRpc({
    jsonrpc: "2.0",
    id: requestId++,
    method: "initialize",
    params: {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "claude-rustudio-toolbox", version: "0.1.0" },
    },
  });

  if (init.payload.error) throw new Error(init.payload.error.message ?? "RuStudio MCP initialization failed.");
  const sessionId = init.response.headers.get("mcp-session-id") ?? undefined;

  const initializedHeaders = new Headers(headers);
  if (sessionId) initializedHeaders.set("mcp-session-id", sessionId);
  await fetch(endpoint, {
    method: "POST",
    headers: initializedHeaders,
    body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
  });

  const call = await postRpc(
    {
      jsonrpc: "2.0",
      id: requestId++,
      method: "tools/call",
      params: {
        name: "import_asset_id",
        arguments: {
          asset_id: assetId,
          ...(parent ? { parent } : {}),
          ...(name ? { name } : {}),
        },
      },
    },
    sessionId,
  );

  if (call.payload.error) throw new Error(call.payload.error.message ?? "RuStudio import failed.");
  const result = call.payload.result as { isError?: boolean; content?: Array<{ type?: string; text?: string }> } | undefined;
  if (result?.isError) {
    throw new Error(result.content?.map((part) => part.text ?? "").join("\n") || "RuStudio reported an import error.");
  }
  return result?.content?.map((part) => part.text ?? "").filter(Boolean).join("\n")
    || JSON.stringify(result ?? call.payload);
}

function createServer(env: Env) {
  const server = new McpServer({
    name: "claude-rustudio-toolbox",
    version: "0.1.0",
  });

  server.registerTool(
    "search_toolbox",
    {
      description: "Search Roblox Creator Store assets. Returns asset names, IDs, creators, types, and available metadata. Search results do not automatically insert anything.",
      inputSchema: {
        query: z.string().min(1).max(120),
        category: z.enum(categories).default("Model"),
        max_results: z.number().int().min(1).max(30).default(10),
        page_token: z.string().optional(),
      },
    },
    async ({ query, category, max_results, page_token }) => {
      const url = new URL("https://apis.roblox.com/toolbox-service/v2/assets:search");
      url.searchParams.set("searchCategoryType", category);
      url.searchParams.set("query", query);
      url.searchParams.set("maxPageSize", String(max_results));
      if (page_token) url.searchParams.set("pageToken", page_token);

      const response = await fetch(url, {
        headers: { accept: "application/json" },
      });
      if (!response.ok) {
        return {
          isError: true,
          content: [{ type: "text", text: `Roblox Creator Store search failed (HTTP ${response.status}).` }],
        };
      }

      const data = await response.json() as {
        creatorStoreAssets?: Array<Record<string, unknown>>;
        totalResults?: number;
        nextPageToken?: string;
        queryCorrection?: unknown;
      };

      return {
        content: [{
          type: "text",
          text: JSON.stringify({
            query,
            category,
            totalResults: data.totalResults ?? null,
            nextPageToken: data.nextPageToken ?? null,
            queryCorrection: data.queryCorrection ?? null,
            assets: data.creatorStoreAssets ?? [],
          }, null, 2),
        }],
      };
    },
  );

  if (env.ENABLE_RUSTUDIO_IMPORT === "true" && env.CLIENT_AUTH_TOKEN) {
    server.registerTool(
      "call_instance_from_toolbox",
      {
        description: "Insert one Roblox Creator Store asset into Workspace through RuStudio. Only call after the user has selected a specific search result and explicitly confirmed the import. This is the only write action exposed by this server. The destination is fixed to Workspace.",
        inputSchema: {
          asset_id: z.number().int().positive(),
          confirmed: z.literal(true).describe("Must be true only after the user explicitly confirms importing the selected asset."),
          name: z.string().max(100).optional(),
        },
      },
      async ({ asset_id, confirmed, name }) => {
        if (confirmed !== true) {
          return {
            isError: true,
            content: [{ type: "text", text: "Import requires explicit user confirmation." }],
          };
        }
        try {
          const message = await callRuStudioImport(env, asset_id, "Workspace", name);
          return { content: [{ type: "text", text: message }] };
        } catch (error) {
          return {
            isError: true,
            content: [{ type: "text", text: error instanceof Error ? error.message : "Unknown RuStudio import error." }],
          };
        }
      },
    );
  }

  return server;
}

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const url = new URL(request.url);
    if (url.pathname === "/") {
      return new Response("Claude RustudioToolbox MCP is running. Connect to /mcp.", {
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }

    // Import stays unavailable until both the feature flag and a separate client token exist.
    if (env.ENABLE_RUSTUDIO_IMPORT === "true") {
      if (!env.CLIENT_AUTH_TOKEN || env.CLIENT_AUTH_TOKEN.length < 32) {
        return new Response("Import is unavailable: configure a separate CLIENT_AUTH_TOKEN secret.", { status: 503 });
      }
      const authorization = request.headers.get("authorization") ?? "";
      const suppliedToken = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
      if (!constantTimeEqual(suppliedToken, env.CLIENT_AUTH_TOKEN)) {
        return new Response("Unauthorized", {
          status: 401,
          headers: { "www-authenticate": "Bearer" },
        });
      }
    }

    return createMcpHandler(() => createServer(env))(request, env, ctx);
  },
};
