/*
 * Winter Engine - Complete Test Runner
 * Runs all test suites and provides comprehensive verification report
 */

const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const ROOT = process.cwd();
console.log('Winter Engine Root:', ROOT);

// Test suites organized by category
const TEST_SUITES = {
  'Core Engine': [
    'test/core.test.js',
    'test/math.test.js',
    'test/engine.test.js',
    'test/physics.test.js',
    'test/physics3d.test.js',
    'test/physics-constraints.test.js',
    'test/physics-constraint-play.test.js',
    'test/physics-constraint-platform.test.js',
    'test/physics-debug.test.js',
    'test/physics-error-collection.test.js',
    'test/physics-soak.test.js',
    'test/physics-stress.test.js'
  ],
  
  'AI System': [
    'test/ai-core.test.js',
    'test/ai-registry.test.mjs',
    'test/ai-tool-registry.test.mjs',
    'test/ai-game-builder.test.js',
    'test/ai-local-agent.test.js',
    'test/ai-local-models.test.js',
    'test/ai-journal.test.js',
    'test/ai-client-config.test.js'
  ],
  
  'Play Session & Animation': [
    'test/play-session.test.js',
    'test/play-animation.test.js',
    'test/play-character.browser.test.mjs',
    'test/play-enemy.browser.test.mjs',
    'test/play-mode.browser.test.mjs',
    'test/character-controller.test.js',
    'test/character.test.js',
    'test/character-api.test.js',
    'test/character.browser.test.mjs'
  ],
  
  'World Streaming & Navigation': [
    'test/origin-rebasing.test.js',
    'test/world-chunk-stream.test.js',
    'test/world-memory-manager.test.js',
    'test/streaming-world.test.js',
    'test/recast-native.test.js',
    'test/navigation-agent.test.mjs',
    'test/hlod.test.js'
  ],
  
  'Rendering & Graphics': [
    'test/render.test.js',
    'test/render.browser.test.mjs',
    'test/render-batching.test.mjs',
    'test/render-context-loss.browser.test.mjs',
    'test/render-pixels.browser.test.mjs',
    'test/render-shadow-matrix.test.js',
    'test/ibl.browser.test.mjs',
    'test/gpu-particles.browser.test.mjs',
    'test/gpu-quality.test.js',
    'test/gpu-quality.browser.test.mjs',
    'test/gpu-webgpu-detect.test.js'
  ],
  
  'Asset Pipeline': [
    'test/asset-pipeline.test.js',
    'test/asset-check.test.js',
    'test/asset-reimport.test.js',
    'test/gltf.test.js',
    'test/ktx2.test.js',
    'test/ktx2.browser.test.mjs',
    'test/draco.test.js',
    'test/draco.browser.test.mjs',
    'test/trellis.test.mjs'
  ],
  
  'Audio': [
    'test/audio-engine.browser.test.mjs',
    'test/audio-real-device.test.js'
  ],
  
  'Editor & Tools': [
    'test/editor-constraints.test.js',
    'test/editor-scene-commands.test.js',
    'test/scene-atomic-load.test.js',
    'test/scene-constraints.test.js',
    'test/scene-references.test.js',
    'test/constraints.js'
  ],
  
  'Electron Integration': [
    'test/electron-app-state.test.js',
    'test/electron-backend.test.js',
    'test/electron-archive-recovery.test.js',
    'test/electron-backup.test.js',
    'test/electron-crash-reopen.test.js',
    'test/electron-diagnostics.test.js',
    'test/electron-export-game.test.js',
    'test/electron-export-verify.test.js',
    'test/electron-gameplay-sandbox.test.js',
    'test/electron-ipc-validation.test.js',
    'test/electron-mcp.test.js',
    'test/electron-mcp-http.test.js',
    'test/electron-navmesh-bake.test.js',
    'test/electron-persistence.test.js',
    'test/electron-player-controls.test.js',
    'test/electron-preview.test.js',
    'test/electron-restore-failures.test.js',
    'test/electron-saves.test.js',
    'test/electron-script-debugger.test.js',
    'test/electron-static-server.test.js',
    'test/electron-terrain-debug-acceptance.test.js',
    'test/electron-visual-assets.test.js'
  ],
  
  'Stability & Performance': [
    'test/stability-soak.test.js',
    'test/quality-switch-leaks.test.js',
    'test/body-limit.test.js',
    'test/large-world-stress.test.mjs',
    'test/large-mesh.test.js',
    'test/large-mesh.browser.test.mjs'
  ],
  
  'Animation Systems': [
    'test/ozz.test.js',
    'test/ozz-blend.test.js',
    'test/ozz-crossfade.test.js',
    'test/skinning.test.js',
    'test/ik-retarget.test.js',
    'test/animation-state-machine.test.js',
    'test/ual-character.browser.test.mjs',
    'test/phase4-animation-ual.test.js',
    'test/phase4-animated-ancestors.test.js',
    'test/phase4-bind-pose.test.js'
  ],
  
  'Phase Tests': [
    'test/phase1-foundation.test.js',
    'test/phase2-gaps.test.js',
    'test/phase2-systems.test.js',
    'test/phase3-character-platform.test.js',
    'test/phase3-demo.browser.test.mjs',
    'test/phase3-lod.test.js',
    'test/phase3-platform.browser.test.mjs',
    'test/phase3-quality.browser.test.mjs',
    'test/phase345-agent.test.js',
    'test/phase4-cleanup.test.js',
    'test/phase4-gameplay.test.js',
    'test/phase4-hierarchy.test.js',
    'test/phase4-jolt-controller.test.js',
    'test/phase4-play-session.test.js',
    'test/phase4-save-load.test.js',
    'test/phase5-assistant.test.js',
    'test/phase6-animation-cubic.test.js'
  ],
  
  'Additional': [
    'test/game.test.js',
    'test/dsm.test.js',
    'test/event-queue.test.js',
    'test/generation.test.mjs',
    'test/input-adapter.browser.test.mjs',
    'test/local-ai.test.mjs',
    'test/model-viewer.browser.test.mjs',
    'test/netfox-e2e.test.js',
    'test/netfox-transport.test.js',
    'test/p2-browser.test.mjs',
    'test/p2-integrations.test.js',
    'test/p2.browser.test.mjs',
    'test/profiler.test.js',
    'test/profiler-overlay.test.js',
    'test/runtime-run-control.test.js',
    'test/runtime-systems.test.js',
    'test/script-recovery-diagnostics.test.js',
    'test/script-sandbox-protocol.test.js',
    'test/third-person.browser.test.mjs',
    'test/toolchain.test.js',
    'test/ui-authoring.test.mjs',
    'test/ui-core.test.js',
    'test/ui-renderer.browser.test.mjs',
    'test/water-sky.browser.test.mjs',
    'test/winter.test.js',
    'test/export-source-zip.test.js',
    'test/export-navmesh.browser.test.mjs',
    'test/game-export.browser.test.mjs',
    'test/engine-defaults.test.js',
    'test/engine.browser.test.mjs',
    'test/engine.services.test.js',
    'test/acestep.test.mjs',
    'test/babylon.browser.test.mjs',
    'test/chatgpt-mcp-http.test.mjs',
    'test/chatterbox.test.mjs',
    'test/comfyui.test.mjs',
    'test/regression-final.test.js',
    'test/asset-browser.browser.test.mjs',
    'test/tangents.test.js'
  ]
};

class TestRunner {
  constructor() {
    this.results = {};
    this.startTime = Date.now();
  }

  async runSuite(suiteName, testFiles) {
    console.log(`\n${'='.repeat(60)}`);
    console.log(`Running: ${suiteName}`);
    console.log('='.repeat(60));

    const results = {
      total: testFiles.length,
      passed: 0,
      failed: 0,
      skipped: 0,
      errors: []
    };

    for (const testFile of testFiles) {
      const fullPath = path.join(ROOT, testFile);
      
      if (!fs.existsSync(fullPath)) {
        console.log(`  ⚠️  SKIP: ${testFile} (not found)`);
        results.skipped++;
        continue;
      }

      try {
        const result = await this.runTest(fullPath);
        if (result.passed) {
          results.passed++;
        } else {
          results.failed++;
          results.errors.push({ file: testFile, output: result.output });
        }
      } catch (err) {
        results.failed++;
        results.errors.push({ file: testFile, error: err.message });
      }
    }

    this.results[suiteName] = results;
    console.log(`\n${suiteName}: ${results.passed}/${results.total} passed, ${results.failed} failed, ${results.skipped} skipped`);
    
    return results;
  }

  runTest(testFile) {
    return new Promise((resolve) => {
      const child = spawn('node', ['--test', '--test-timeout=120000', testFile], {
        cwd: ROOT,
        stdio: 'pipe'
      });

      let stdout = '';
      let stderr = '';

      child.stdout.on('data', (data) => {
        stdout += data.toString();
      });

      child.stderr.on('data', (data) => {
        stderr += data.toString();
      });

      child.on('close', (code) => {
        const passed = code === 0;
        resolve({
          passed,
          output: stdout + stderr
        });
      });

      child.on('error', (err) => {
        resolve({
          passed: false,
          output: err.message
        });
      });
    });
  }

  generateReport() {
    const duration = ((Date.now() - this.startTime) / 1000).toFixed(2);
    
    let totalPassed = 0;
    let totalFailed = 0;
    let totalSkipped = 0;
    let totalTests = 0;

    console.log('\n' + '='.repeat(70));
    console.log('WINTER ENGINE - COMPREHENSIVE TEST VERIFICATION REPORT');
    console.log('='.repeat(70));
    console.log(`Duration: ${duration}s`);
    console.log('='.repeat(70));

    for (const [suite, results] of Object.entries(this.results)) {
      totalPassed += results.passed;
      totalFailed += results.failed;
      totalSkipped += results.skipped;
      totalTests += results.total;

      const status = results.failed === 0 ? '✅' : '❌';
      const successRate = results.total > 0 ? ((results.passed / results.total) * 100).toFixed(1) : '0.0';
      
      console.log(`${status} ${suite.padEnd(35)} ${String(results.passed).padStart(3)}/${String(results.total).padEnd(3)} (${successRate}%)`);
    }

    console.log('='.repeat(70));
    console.log(`TOTAL: ${totalPassed} passed, ${totalFailed} failed, ${totalSkipped} skipped`);
    console.log(`SUCCESS RATE: ${totalTests > 0 ? ((totalPassed / totalTests) * 100).toFixed(2) : 0}%`);
    console.log('='.repeat(70));

    if (totalFailed > 0) {
      console.log('\n❌ FAILED TESTS:');
      for (const [suite, results] of Object.entries(this.results)) {
        if (results.errors.length > 0) {
          console.log(`\n${suite}:`);
          for (const error of results.errors) {
            console.log(`  - ${error.file}: ${error.error || 'Test failed'}`);
          }
        }
      }
    }

    console.log('\n' + '='.repeat(70));
    if (totalFailed === 0) {
      console.log('✅ ALL TESTS PASSED - WINTER ENGINE IS FULLY OPERATIONAL');
    } else {
      console.log(`⚠️  ${totalFailed} TESTS FAILED - REVIEW OUTPUT ABOVE`);
    }
    console.log('='.repeat(70));

    return {
      totalPassed,
      totalFailed,
      totalSkipped,
      totalTests,
      duration: parseFloat(duration)
    };
  }
}

// Run all tests
(async () => {
  const runner = new TestRunner();
  
  for (const [suiteName, testFiles] of Object.entries(TEST_SUITES)) {
    await runner.runSuite(suiteName, testFiles);
  }
  
  const summary = runner.generateReport();
  
  process.exit(summary.totalFailed > 0 ? 1 : 0);
})();