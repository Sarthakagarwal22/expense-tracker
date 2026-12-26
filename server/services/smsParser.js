const path = require('path');

// Single source of truth compiled from ../../shared/sms-parser/*.ts
// Kept in `cjs/` (not `dist/`) so .gitignore does not skip it on Render deploys.
const parserModulePath = path.resolve(
  __dirname,
  '../../shared/sms-parser/cjs/notificationParser.js'
);

const { parseBankNotification, classifyExpense } = require(parserModulePath);

module.exports = {
  parseBankNotification,
  classifyExpense,
};
