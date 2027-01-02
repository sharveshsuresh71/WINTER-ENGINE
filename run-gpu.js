const { execSync } = require('child_process');
try {
  const result = execSync('node --test --test-timeout=180000 test/gpu-particles.browser.test.mjs', { cwd: 'C:\\Users\\sweth\\Downloads\\GAME ENGINE\\WINTER-ENGINE', encoding: 'utf8', maxBuffer: 1024*1024 });
  console.log('GPU PARTICLES RESULT:', result.substring(0, 2000));
} catch (e) {
  console.log('ERROR:', e.message?.substring(0, 2000));
}