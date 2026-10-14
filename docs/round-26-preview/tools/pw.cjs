const { createRequire } = require('module');
const r = createRequire('D:/Business/CaseCapture/apps/web/package.json');
module.exports = { chromium: r('@playwright/test').chromium, sharp: createRequire('D:/Business/CaseCapture/package.json')('sharp'), BASE: 'http://localhost:5374' };
