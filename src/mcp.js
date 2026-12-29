// dashboard grammar v1, slice c: mcp endpoint (json-rpc 2.0).
//
// two token classes, both scoped to one instance:
// - wiring: declarative dashboard wiring only (components/templates/units/
//   bindings/settings/export/import). no task content, no code execution.
// - task: task rows only. for encrypted instances task content comes back as
//   ciphertext + plaintext metadata; the mcp caller decrypts with the agent
//   copy of the instance key if it holds one. the server does not decrypt
//   for token callers.
// docs + diagnostics are readable by either class, own instance only.
// tools/list is filtered by class, and tools/call enforces the same filter
// (listing is not the security boundary, calling checks again).

const obj = (properties = {}, required = []) => ({
  type: "object",
  properties,
  required,
  additionalProperties: true,
});
const str = { type: "string" };

export const MCP_TOOLS = [
  // wiring class
  { name: "list_components", class: "wiring", description: "list catalogue components that can be added as units", inputSchema: obj() },
  { name: "list_templates", class: "wiring", description: "list available dashboard templates", inputSchema: obj() },
  { name: "list_units", class: "wiring", description: "list units on this instance's dashboard, in order", inputSchema: obj() },
  { name: "add_unit", class: "wiring", description: "add a unit from a catalogue component; binding is a declarative source name like tasks:needs-you", inputSchema: obj({ componentId: str, component: str, paneId: str, title: str, settings: { type: "object" }, binding: str }) },
  { name: "remove_unit", class: "wiring", description: "remove a unit by id", inputSchema: obj({ unitId: str }, ["unitId"]) },
  { name: "reorder_unit", class: "wiring", description: "reorder units: pass the full ordered id list, or unitId + toIndex", inputSchema: obj({ order: { type: "array", items: str }, unitId: str, toIndex: { type: "number" } }) },
  { name: "set_binding", class: "wiring", description: "set a unit's declarative data binding (source name string, e.g. tasks:needs-you)", inputSchema: obj({ unitId: str, binding: str }, ["unitId", "binding"]) },
  { name: "set_settings", class: "wiring", description: "set a unit's settings", inputSchema: obj({ unitId: str, settings: { type: "object" } }, ["unitId", "settings"]) },
  { name: "apply_template", class: "wiring", description: "apply a template to this instance's dashboard", inputSchema: obj({ templateId: str }, ["templateId"]) },
  { name: "save_template", class: "wiring", description: "save this instance's current dashboard as a named template on the instance", inputSchema: obj({ name: str }, ["name"]) },
  { name: "export_dashboard", class: "wiring", description: "export this instance's grammar doc plus its overlay components", inputSchema: obj() },
  { name: "import_dashboard", class: "wiring", description: "import a grammar doc (object or exported json text) with optional overlay components, replacing this instance's dashboard wiring; all-or-nothing", inputSchema: obj({ doc: { type: "object" }, text: str, overlay: { type: "array" } }) },
  { name: "list_overlay", class: "wiring", description: "list this instance's overlay components (declarative, tenant-namespaced)", inputSchema: obj() },
  { name: "add_overlay_component", class: "wiring", description: "add a declarative overlay component in this tenant's namespace delegating to a global component; never code, never shadowing a global", inputSchema: obj({ component: { type: "object" } }, ["component"]) },
  { name: "remove_overlay_component", class: "wiring", description: "remove an overlay component by id (refused while units use it)", inputSchema: obj({ componentId: str }, ["componentId"]) },
  { name: "list_providers", class: "wiring", description: "list data providers, content types they produce, scope, and this instance's provider state (credential refs only, never secrets)", inputSchema: obj() },
  // task class
  { name: "task_create", class: "task", description: "create a task; content is encrypted at rest on encrypted instances", inputSchema: obj({ title: str, body: str, notes: str, status: str, priority: str, due: str, group: str }) },
  { name: "task_list", class: "task", description: "list tasks; encrypted instances return ciphertext + metadata", inputSchema: obj() },
  { name: "task_update", class: "task", description: "update task content and/or metadata by id", inputSchema: obj({ id: str, title: str, body: str, notes: str, status: str, priority: str, due: str, group: str }, ["id"]) },
  { name: "task_filter", class: "task", description: "filter tasks by plaintext metadata: status, priority, group, dueBefore, dueAfter", inputSchema: obj({ status: str, priority: str, group: str, dueBefore: str, dueAfter: str }) },
  // either class
  { name: "docs_search", class: "any", description: "search the dashboard grammar support docs", inputSchema: obj({ query: str }, ["query"]) },
  { name: "docs_read", class: "any", description: "read the dashboard grammar support docs", inputSchema: obj() },
  { name: "diagnostics", class: "any", description: "diagnostics for this token's own instance only", inputSchema: obj() },
  { name: "support_propose", class: "any", description: "propose a support-store entry (runbook/error fix) for curation; never writes the store directly", inputSchema: obj({ title: str, body: str }, ["title", "body"]) },
];

export function toolsForClass(tokenClass) {
  return MCP_TOOLS
    .filter((t) => tokenClass === "session" || t.class === "any" || t.class === tokenClass)
    .map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
}

function rpcError(id, code, message) {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

// ops: map of tool name -> async (args) => json-serializable result.
// supplied by server.js, already bound to the token's instance.
export async function handleMcp(body, { tokenClass, ops }) {
  if (!body || body.jsonrpc !== "2.0" || typeof body.method !== "string") {
    return rpcError(body?.id, -32600, "invalid json-rpc request");
  }
  const id = body.id ?? null;

  if (body.method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: body.params?.protocolVersion || "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "dashboard-grammar", version: "1.0.0" },
      },
    };
  }
  if (body.method === "notifications/initialized") return null;
  if (body.method === "ping") return { jsonrpc: "2.0", id, result: {} };

  if (body.method === "tools/list") {
    return { jsonrpc: "2.0", id, result: { tools: toolsForClass(tokenClass) } };
  }

  if (body.method === "tools/call") {
    const name = body.params?.name;
    const args = body.params?.arguments || {};
    const tool = MCP_TOOLS.find((t) => t.name === name);
    if (!tool) return rpcError(id, -32602, `unknown tool: ${name}`);
    if (tokenClass !== "session" && tool.class !== "any" && tool.class !== tokenClass) {
      return rpcError(id, -32001, `tool ${name} requires a ${tool.class} token`);
    }
    const op = ops?.[name];
    if (!op) return rpcError(id, -32601, `tool not implemented: ${name}`);
    try {
      const result = await op(args);
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify(result) }],
          structuredContent: result,
          isError: false,
        },
      };
    } catch (err) {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: String(err?.message || err) }],
          isError: true,
        },
      };
    }
  }

  return rpcError(id, -32601, `unknown method: ${body.method}`);
}
