const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
const sharedDir = path.resolve(__dirname, '../shared');

config.watchFolders = [...(config.watchFolders || []), sharedDir];

module.exports = config;
