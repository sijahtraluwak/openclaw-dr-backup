const fs = require("fs");
const path = require("path");

const AGENTS_DIR = "/root/rag/agents";
const VALID_CATEGORIES = ["decisions", "preferences", "lessons", "commitments", "people", "projects", "handoffs"];

function slugify(text) {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
}

async function saveToVault(agentId, category, title, content, tags) {
  if (!agentId) return { success: false, error: "agent_id is required" };
  if (!VALID_CATEGORIES.includes(category)) return { success: false, error: "Invalid category. Must be one of: " + VALID_CATEGORIES.join(", ") };
  if (!title || !content) return { success: false, error: "title and content are required" };

  const vaultDir = path.join(AGENTS_DIR, agentId, "vault");
  if (!fs.existsSync(vaultDir)) return { success: false, error: "No vault found for agent " + agentId };

  const categoryDir = path.join(vaultDir, category);
  if (!fs.existsSync(categoryDir)) {
    fs.mkdirSync(categoryDir, { recursive: true });
  }

  const slug = slugify(title);
  const filename = slug + ".md";
  const filepath = path.join(categoryDir, filename);

  if (fs.existsSync(filepath)) {
    return { success: false, error: "Memory file already exists: vault/" + category + "/" + filename + ". Use a more specific title." };
  }

  const now = new Date().toISOString();
  const tagsYaml = (tags && tags.length) ? "\ntags: [" + tags.join(", ") + "]" : "";
  const frontmatter = "---\n" +
    "title: \"" + title.replace(/"/g, "\\\"") + "\"\n" +
    "memoryType: " + category + "\n" +
    "agent_id: " + agentId + "\n" +
    "source: slack\n" +
    "created_at: " + now + tagsYaml + "\n" +
    "---\n\n";

  fs.writeFileSync(filepath, frontmatter + content.trim() + "\n", "utf8");

  const indexPath = path.join(vaultDir, "index.md");
  if (fs.existsSync(indexPath)) {
    const indexEntry = "\n- [" + title + "](" + category + "/" + filename + ") — " + now.slice(0, 10) + "\n";
    fs.appendFileSync(indexPath, indexEntry, "utf8");
  }

  return { success: true, file: "vault/" + category + "/" + filename, agent: agentId, category: category, title: title };
}

module.exports = { saveToVault, VALID_CATEGORIES };
