// Test double for a vendor CLI: prints the arguments it received as JSON, exactly once.
process.stdout.write(`${JSON.stringify({ argv: process.argv.slice(2) })}\n`)
