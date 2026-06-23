/**
 * CK-505 Autonomy Middleware
 * Enforces autonomy policy checks at the agent-router request level
 */

async function autonomyCheckMiddleware(req, res, next) {
  // Load matrix at request time to get fresh version
  try {
    const matrixLoader = require('./matrix-loader');
    const matrix = await matrixLoader.load();

    // Only check requests with explicit task_category
    const taskCategory = req.body?.task_category;
    if (!taskCategory) {
      return next(); // No category = no autonomy check required
    }

    const categoryPolicy = matrix.matrix[taskCategory];

    if (!categoryPolicy) {
      console.log(`[Autonomy] Unknown category: ${taskCategory}`);
      return res.status(403).json({
        response: `Autonomy violation: unknown task category "${taskCategory}"`,
      });
    }

    // For now, treat all requests as requiring "Confirmation" level
    const actionLevel = 'Confirmation';

    if (!categoryPolicy[actionLevel]) {
      console.log(
        `[Autonomy] ${taskCategory} does not allow "${actionLevel}" action`
      );
      return res.status(403).json({
        response: `Autonomy violation: ${taskCategory} actions do not support confirmation`,
      });
    }

    // Action is allowed - attach autonomy info to request
    req.autonomy = {
      category: taskCategory,
      actionLevel: actionLevel,
      checked: true,
    };

    console.log(
      `[Autonomy] ✅ ${taskCategory}/${actionLevel} CHECK PASSED`
    );
    next();
  } catch (err) {
    console.error(`[Autonomy] Middleware error: ${err.message}`);
    res.status(500).json({
      response: `Autonomy check failed: ${err.message}`,
    });
  }
}

module.exports = autonomyCheckMiddleware;
