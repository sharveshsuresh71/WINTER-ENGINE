const { createProgram } = require('typescript');
const program = createProgram({
  rootNames: ["./src/ai/agent.ts"],
  options: { noEmit: true }
});
const errors = program.getPreEmitErrors?.();
if (errors && errors.length > 0) {
  for (const err of errors) {
    console.error('Error:', err.messageText);
  }
} else {
  console.log('No type errors found');
}