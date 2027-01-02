const { execSync } = require('child_process');
try {
  const result = execSync('npm run build:winter', { cwd: 'C:\\Users\\sweth\\Downloads\\GAME ENGINE\\WINTER-ENGINE', encoding: 'utf8', maxBuffer: 1024*1024 });
  console.log('STDOUT:', result);
} catch (e) {
  console.log('STDERR:', e.stderr?.substring(0, 3000));
  console.log('STDOUT:', e.stdout?.substring(0, 3000));
}