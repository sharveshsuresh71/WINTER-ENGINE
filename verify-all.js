const { execSync } = require('child_process');

const testFiles = [
  'test/agent-core.test.mjs',
  'test/ai-core.test.mjs', 
  'test/ai-registry.test.mjs',
  'test/ai-tool-registry.test.mjs',
  'test/gpu-particles.browser.test.mjs',
  'test/play-session.test.js',
  'test/origin-rebasing.test.js',
  'test/world-chunk-stream.test.js'
];

let allPassed = true;

for (const tf of testFiles) {
  try {
    const result = execSync(`node --test --test-timeout=120000 "${tf}"`, {
      cwd: 'C:\\Users\\sweth\\Downloads\\GAME ENGINE\\WINTER-ENGINE',
      encoding: 'utf8',
      maxBuffer: 1024 * 1024
    });
    // Count passes and fails
    const passCount = (result.match(/ℹ tests \d+/g) || [])[0] || '?';
    const failMatch = result.match(/fail (\d+)/);
    const failCount = failMatch ? parseInt(failMatch[1]) : 0;
    
    console.log(`✅ ${tf}: ${passCount}, fails: ${failCount}`);
    if (failCount > 0) allPassed = false;
  } catch (e) {
    console.error(`❌ ${tf}: ERROR - ${e.message.substring(0, 200)}`);
    allPassed = false;
  }
}

console.log('\n' + '='.repeat(60));
console.log(allPassed ? '🎉 ALL TESTS PASSED' : '⚠️ SOME TESTS FAILED');
console.log('='.repeat(60));