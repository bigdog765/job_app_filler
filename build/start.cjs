const { startBridge } = require('../server/index.cjs')

// One process owns both resources, including on Windows. Bind before starting
// Webpack so a second npm start cannot overwrite a running build's dist folder.
const server = startBridge()
let watcher

function stop() {
  server.close()
  server.closeAllConnections()
  watcher?.close()
}

process.once('SIGINT', stop)
process.once('SIGTERM', stop)
server.once('listening', () => {
  console.log('Building the extension and watching for changes. Press Ctrl+C to stop both services.')
  const webpack = require('webpack')
  const compiler = webpack(require('../webpack.dev.js'))
  watcher = compiler.watch({}, (error, stats) => {
    if (error) {
      console.error(error.message)
      process.exitCode = 1
      stop()
      return
    }
    console.log(stats.toString({ preset: 'minimal', colors: process.stdout.isTTY }))
  })
})
