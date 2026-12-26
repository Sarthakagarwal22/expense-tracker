const path = require('path');

// Single source of truth compiled from ../../shared/sms-parser/*.ts
const parserModulePath = path.resolve(
  __dirname,
  '../../shared/sms-parser/dist/notificationParser.js'
);

const { parseBankNotification, classifyExpense } = require(parserModulePath);

module.exports = {
  parseBankNotification,
  classifyExpense,
};
