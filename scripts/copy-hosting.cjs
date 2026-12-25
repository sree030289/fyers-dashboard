const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const destDir = path.join(root, 'public');
fs.mkdirSync(destDir, { recursive: true });
fs.copyFileSync(path.join(root, 'index.html'), path.join(destDir, 'index.html'));
