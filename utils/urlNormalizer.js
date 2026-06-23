const url = require('url');

/**
 * Normalize a URL for secure comparison
 * @param {string} urlString - URL to normalize
 * @returns {object} { origin, pathname } with normalized components
 */
function normalizeUrl(urlString) {
  try {
    const parsed = new url.URL(urlString);

    // Lowercase hostname
    let hostname = parsed.hostname.toLowerCase();

    // Strip default ports
    const port = parsed.port;
    const protocol = parsed.protocol;
    if ((protocol === 'http:' && port === '80') ||
        (protocol === 'https:' && port === '443')) {
      // Default port, don't include in origin
      parsed.port = '';
    }

    // Reconstruct origin with lowercase hostname
    let origin = parsed.protocol + '//' + hostname;
    if (parsed.port) {
      origin += ':' + parsed.port;
    }

    // Remove trailing slash from pathname
    let pathname = parsed.pathname;
    if (pathname.endsWith('/') && pathname !== '/') {
      pathname = pathname.slice(0, -1);
    }

    return {
      origin: origin,
      pathname: pathname,
      search: parsed.search,
      hash: parsed.hash,
      fullPath: pathname + parsed.search + parsed.hash
    };
  } catch (err) {
    return {
      error: 'Invalid URL: ' + err.message,
      valid: false
    };
  }
}

/**
 * Check if normalized URL matches an allowlist entry
 * @param {string} urlString - URL to check
 * @param {array} allowlist - Array of { origin, prefix } entries
 * @returns {object} { allowed: boolean, reason?, matchedEntry? }
 */
function matchesAllowlist(urlString, allowlist) {
  if (!Array.isArray(allowlist) || allowlist.length === 0) {
    return {
      allowed: false,
      reason: 'Allowlist is empty'
    };
  }

  const normalized = normalizeUrl(urlString);
  if (normalized.error) {
    return {
      allowed: false,
      reason: normalized.error
    };
  }

  // Check each allowlist entry
  for (const entry of allowlist) {
    const allowedOrigin = entry.origin.toLowerCase();
    const allowedPrefix = entry.prefix;

    // Origin must match exactly (after normalization)
    if (normalized.origin !== allowedOrigin) {
      continue;
    }

    // Pathname must start with prefix
    if (!normalized.pathname.startsWith(allowedPrefix)) {
      continue;
    }

    // Both origin and prefix match
    return {
      allowed: true,
      origin: normalized.origin,
      prefix: allowedPrefix,
      matchedEntry: entry,
      fullUrl: normalized.origin + normalized.fullPath
    };
  }

  // No match found
  return {
    allowed: false,
    reason: `URL origin/prefix not in allowlist. Tried: ${normalized.origin}${normalized.pathname}`
  };
}

/**
 * Validate a full allowlist structure
 * @param {array} allowlist - Array of { origin, prefix } entries
 * @returns {object} { valid: boolean, errors: [] }
 */
function validateAllowlist(allowlist) {
  const errors = [];

  if (!Array.isArray(allowlist)) {
    errors.push('Allowlist must be an array');
    return { valid: false, errors };
  }

  for (let i = 0; i < allowlist.length; i++) {
    const entry = allowlist[i];

    if (!entry.origin) {
      errors.push(`Entry ${i}: missing 'origin' field`);
    }
    if (!entry.prefix) {
      errors.push(`Entry ${i}: missing 'prefix' field`);
    }
    if (entry.origin && !entry.prefix.startsWith('/')) {
      errors.push(`Entry ${i}: prefix must start with '/'`);
    }
  }

  return {
    valid: errors.length === 0,
    errors: errors
  };
}

module.exports = {
  normalizeUrl,
  matchesAllowlist,
  validateAllowlist
};
