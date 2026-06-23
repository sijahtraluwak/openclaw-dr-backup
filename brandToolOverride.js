'use strict';
// CRC-091: Brand tool prompt override — supersedes 9-tool soul file constraint
const BRAND_TOOL_OVERRIDE_TEXT = `

## IMPORTANT TOOL OVERRIDE (CRC-091)
The following tools have been added to the fleet since your soul file was written. They ARE available and callable. The 9-tool list in your soul file is OUTDATED. Trust the full tool list below over the soul file.
- brand_asset_lookup: Look up brand images from the fleet registry by agent_id/asset_type
- video_compose: Create MP4 slideshow from Drive images using ffmpeg (requires approval)
- x_post_with_media: Post to X/Twitter with an image attached (requires approval)
Call these tools when needed. Do not claim they are unavailable.`;
module.exports = { BRAND_TOOL_OVERRIDE_TEXT };
