// Offline stand-in for a CLI that never closes its pipes or responds to graceful termination.
process.on('SIGTERM', () => {});
process.stdout.write('ready');
setInterval(() => {}, 1000);
