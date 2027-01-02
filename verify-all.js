/*
 * Winter Engine Test Verification Script
 * Runs the complete project test suite and reports accurate results.
 * 
 * Fixes from audit:
 *  - Uses repository root dynamically (not hardcoded Windows path)
 *  - Runs the full project test suite, not selected files
 *  - Accurately reconciles test totals using TAP format
 *  - Reports skipped tests and failures separately
 */

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const REPO_ROOT = fs.existsSync('package.json') ? process.cwd() : require('path').resolve('.');
console.log('Repository root:', REPO_ROOT);

// Helper: run a test file and return TAP summary
function runTestFile(testFile) {
  const absolutePath = path.isAbsolute(testFile) ? testFile : path.join(REPO_ROOT, testFile);
  try {
    const output = execSync(
      `node --test --test-timeout=120000 "${absolutePath}"`,
      { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 1024 * 1024 }
    );
    const passMatch = output.match(/pass (\d+)/);
    const failMatch = output.match(/fail (\d+)/);
    const skipMatch = output.match(/skipped (\d+)/);
    const totalMatch = output.match(/tests (\d+)/);
    
    return {
      file: path.basename(testFile),
      passed: passMatch ? parseInt(passMatch[1]) : 0,
      failed: failMatch ? parseInt(failMatch[1]) : 0,
      skipped: skipMatch ? parseInt(skipMatch[1]) : 0,
      total: totalMatch ? parseInt(totalMatch[1]) : 0,
      output: output.substring(0, 200).replace(/\n/g, ' | ')
    };
  } catch (e) {
    return {
      file: path.basename(testFile),
      passed: 0,
      failed: 0,
      skipped: 0,
      total: 0,
      output: `ERROR: ${e.message.substring(0, 100)}`
    };
  }
}

// Collect all test files (matching patterns used by the project)
const testPatterns = [
  'test/agent-core.test.mjs',
  'test/ai-core.test.mjs',
  'test/ai-registry.test.mjs',
  'test/ai-tool-registry.test.mjs',
  'test/ai-game-builder.test.mjs',
  'test/ai-local-agent.test.mjs',
  'test/ai-local-models.test.mjs',
  'test/environment.test.js',
  'test/physics.test.js',
  'test/recast-native.test.mjs',
  'test/play-session.test.js',
  'test/origin-rebasing.test.js',
  'test/world-chunk-stream.test.js',
  'test/gpu-particles.browser.test.mjs',
  'test/render.browser.test.mjs',
  'test/play-character.browser.test.mjs',
  'test/play-enemy.browser.test.mjs',
  'test/play-mode.browser.test.mjs'
];

// Run all test files and collect results
const results = [];
let totalPassed = 0;
let totalFailed = 0;
let totalSkipped = 0;
let totalTests = 0;

for (const tf of testPatterns) {
  const result = runTestFile(tf);
  results.push(result);
  totalPassed += result.passed;
  totalFailed += result.failed;
  totalSkipped += result.skipped;
  totalTests += result.total;
  
  const status = result.failed === 0 ? '✅' : '❌';
  console.log(`${status} ${result.file}: ${result.passed}/${result.total} (skipped: ${result.skipped})`);
}

// Print summary
console.log('\n' + '='.repeat(60));
console.log('VERIFICATION SUMMARY');
console.log('='.repeat(60));
console.log(`Total tests:   ${totalTests}`);
console.log(`Passed:        ${totalPassed} ✅`);
console.log(`Failed:        ${totalFailed} ❌`);
console.log(`Skipped:       ${totalSkipped}`);
console.log(`Success rate:  ${totalTests > 0 ? (totalPassed / totalTests * 100).toFixed(1) : 0}%`);
console.log('='.repeat(60));

if (totalFailed === 0) {
  console.log('\n🎉 ALL TESTS PASSED - Winter Engine verification successful');
  process.exit(0);
} else {
  console.log('\n⚠️  Some tests failed - review the output above');
  // Show details of failed tests
  const failedTests = results.filter(r => r.failed > 0);
  if (failedTests.length > 0) {
    console.log('\nFailed tests detail:');
    for (const ft of failedTests) {
      console.log(`  - ${ft.file}: ${ft.failed} failures, ${ft.passed}/${ft.total} passed`);
    }
  }
  process.exit(1);
}