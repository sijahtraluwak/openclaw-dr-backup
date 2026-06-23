
// ── READ NOTION PAGE (full block content) ────────────────────────────────────
// Recursively fetches all block children for a given page_id,
// extracts plain text, and returns it as a single string.

const https = require("https");

function notionReq(method, path, body, token) {
  return new Promise((resolve) => {
    const bodyStr = body ? JSON.stringify(body) : null;
    const headers = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "Notion-Version": "2022-06-28",
    };
    if (bodyStr) headers["Content-Length"] = Buffer.byteLength(bodyStr);
    const req = https.request(
      { hostname: "api.notion.com", path, method, headers },
      (res) => {
        let data = "";
        res.on("data", (chunk) => (data += chunk));
        res.on("end", () => {
          try { resolve(JSON.parse(data)); }
          catch (e) { resolve({ error: e.message, raw: data }); }
        });
      }
    );
    req.on("error", (e) => resolve({ error: e.message }));
    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

function extractText(richTextArr) {
  if (!Array.isArray(richTextArr)) return "";
  return richTextArr.map((t) => t.plain_text || "").join("");
}

function blockToText(block) {
  const t = block.type;
  const data = block[t];
  if (!data) return "";

  // Most block types have rich_text
  if (data.rich_text) {
    const text = extractText(data.rich_text);
    if (t === "heading_1") return `# ${text}`;
    if (t === "heading_2") return `## ${text}`;
    if (t === "heading_3") return `### ${text}`;
    if (t === "bulleted_list_item") return `• ${text}`;
    if (t === "numbered_list_item") return `1. ${text}`;
    if (t === "to_do") return `[${data.checked ? "x" : " "}] ${text}`;
    if (t === "toggle") return `▸ ${text}`;
    if (t === "quote") return `> ${text}`;
    if (t === "callout") return `💡 ${text}`;
    if (t === "code") return "```\n" + text + "\n```";
    return text;
  }

  // Table rows
  if (t === "table_row" && Array.isArray(data.cells)) {
    return data.cells.map((cell) => extractText(cell)).join(" | ");
  }

  // Divider
  if (t === "divider") return "---";

  // Child page / child database
  if (t === "child_page") return `📄 ${data.title}`;
  if (t === "child_database") return `🗃 ${data.title}`;

  return "";
}

async function readNotionPage(pageId) {
  const token = process.env.NOTION_TOKEN;
  if (!token) return { success: false, error: "NOTION_TOKEN not configured" };

  const cleanId = pageId.replace(/-/g, "");
  const allLines = [];
  const childPages = [];
  let cursor;
  let depth = 0;
  const maxBlocks = 500; // safety cap
  let blockCount = 0;

  async function fetchChildren(blockId, indent) {
    if (depth > 3) return; // max nesting
    let startCursor;
    do {
      const path =
        `/v1/blocks/${blockId}/children?page_size=100` +
        (startCursor ? `&start_cursor=${startCursor}` : "");
      const resp = await notionReq("GET", path, null, token);
      if (resp.error || resp.status === 404) {
        allLines.push(`[Error fetching blocks: ${resp.error || resp.message || "not found"}]`);
        return;
      }
      for (const block of resp.results || []) {
        blockCount++;
        if (blockCount > maxBlocks) {
          allLines.push("[...truncated at 500 blocks]");
          return;
        }
        if (block.type === "child_page") {
          childPages.push({ title: block.child_page.title, id: block.id });
        }
        const line = blockToText(block);
        if (line) allLines.push("  ".repeat(indent) + line);
        if (block.has_children && block.type !== "child_page" && block.type !== "child_database") {
          depth++;
          await fetchChildren(block.id, indent + 1);
          depth--;
        }
      }
      startCursor = resp.has_more ? resp.next_cursor : null;
    } while (startCursor);
  }

  // Also fetch the page title
  const pageResp = await notionReq("GET", `/v1/pages/${cleanId}`, null, token);
  if (pageResp.error || pageResp.status === 404) {
    return { success: false, error: `Could not fetch page: ${pageResp.error || pageResp.message || "not found"}` };
  }
  let title = "(untitled)";
  if (pageResp.properties) {
    for (const prop of Object.values(pageResp.properties)) {
      if (prop.type === "title" && prop.title?.[0]?.plain_text) {
        title = prop.title[0].plain_text;
        break;
      }
    }
  }

  await fetchChildren(cleanId, 0);

  return {
    success: true,
    title,
    page_id: cleanId,
    url: pageResp.url || null,
    content: allLines.join("\n"),
    child_pages: childPages,
    block_count: blockCount,
  };
}

module.exports = { readNotionPage };
