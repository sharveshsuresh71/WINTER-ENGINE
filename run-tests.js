const { execSync } = require('child_process');
try {
  const result = execSync('node --test --test-timeout=120000 test/play-session.test.js test/origin-rebasing.test.js test/world-chunk-stream.test.js', { cwd: 'C:\\Users\\sweth\\Downloads\\GAME ENGINE\\WINTER-ENGINE', encoding: 'utf8', maxBuffer: 1024*1024 });
  console.log('STDOUT:', result);
} catch (e) {
  console.log('STDERR:', e.stderr?.substring(0, 3000));
  console.log('STDOUT:', e.stdout?.substring(0, 3000));
}