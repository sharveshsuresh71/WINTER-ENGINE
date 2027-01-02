const { execSync } = require('child_process');
try {
  const result = execSync('node --test --test-timeout=120000 test/ai-local-models.test.js', { cwd: 'C:\\Users\\sweth\\Downloads\\GAME ENGINE\\WINTER-ENGINE', encoding: 'utf8', maxBuffer: 1024*1024 });
  console.log('AI MODELS RESULT:', result.substring(0, 2000));
} catch (e) {
  console.log('ERROR:', e.message?.substring(0, 2000));
}