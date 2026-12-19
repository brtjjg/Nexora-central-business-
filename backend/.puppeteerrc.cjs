const { join } = require('path');

/**
 * @type {import("puppeteer").Configuration}
 */
module.exports = {
  // Store Chrome cache inside the project folder so it persists
  // between the build and runtime stages on Render
  cacheDirectory: join(__dirname, '.cache', 'puppeteer'),
};
