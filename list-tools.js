const fs = require('fs');
const content = fs.readFileSync('desktop-electron/backend/canonical-tool-registry.js', 'utf8');
const regex = /"name":\s*"([^"]+)"/g;
let match;
while ((match = regex.exec(content)) !== null) {
  console.log(match[1]);
}