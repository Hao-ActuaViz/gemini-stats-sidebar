import * as esbuild from 'esbuild'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const root = resolve(__dirname, '..')
const dist = join(root, 'dist')

mkdirSync(dist, { recursive: true })
mkdirSync(join(root, 'dist-test'), { recursive: true })

// 1. Bundle MCP stdio server
await esbuild.build({
  entryPoints: [join(root, 'src', 'mcp-server.ts')],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  outfile: join(dist, 'mcp-server.mjs'),
  banner: {
    js: 'import { createRequire as __cr } from "node:module"; const require = __cr(import.meta.url);',
  },
})

// 2. Bundle CLI tool
await esbuild.build({
  entryPoints: [join(root, 'src', 'cli.ts')],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  outfile: join(dist, 'cli.mjs'),
})

// 3. Bundle MCP App frontend & inline into single-file dist/app.html
const appBundle = await esbuild.build({
  entryPoints: [join(root, 'src', 'app-client.ts')],
  bundle: true,
  platform: 'browser',
  target: 'es2022',
  format: 'iife',
  minify: true,
  write: false,
})

const css = readFileSync(join(root, 'src', 'ui-styles.css'), 'utf-8')
const js = appBundle.outputFiles[0].text

// Escape </script> if it ever appeared inside a string literal
const safeJs = js.replace(/<\/script>/gi, '<\\/script>')

const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<meta name="color-scheme" content="light dark" />
<title>Stats</title>
<style>
${css}
</style>
</head>
<body>
<div id="app"></div>
<script>
${safeJs}
</script>
</body>
</html>
`
writeFileSync(join(dist, 'app.html'), html, 'utf-8')

// 4. Bundle Chrome Side Panel script & CSS (external files for MV3 CSP)
await esbuild.build({
  entryPoints: [join(root, 'src', 'chrome-sidepanel.ts')],
  bundle: true,
  platform: 'browser',
  target: 'chrome120',
  format: 'esm',
  outfile: join(root, 'chrome-extension', 'sidepanel', 'sidepanel.js'),
})
writeFileSync(join(root, 'chrome-extension', 'sidepanel', 'sidepanel.css'), css, 'utf-8')

// 5. Bundle unit tests for node --test
await esbuild.build({
  entryPoints: [join(root, 'tests', 'stats.test.ts')],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  outfile: join(root, 'dist-test', 'stats.test.js'),
})

console.log('Built dist/mcp-server.mjs, dist/cli.mjs, dist/app.html, chrome-extension/sidepanel/sidepanel.js, dist-test/stats.test.js')
