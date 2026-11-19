const app = require('./service.js');
const logger = require('./logger.js');

// Errors that escape Express entirely (e.g. a rejected promise nobody awaited).
process.on('uncaughtException', (err) => {
  console.error(err);
  logger.unhandledErrorLogger(err);
  // State is unknown after an uncaught exception; give the log a moment to send, then exit.
  setTimeout(() => process.exit(1), 1000);
});
process.on('unhandledRejection', (err) => {
  console.error(err);
  logger.unhandledErrorLogger(err);
});

const port = process.argv[2] || 3000;
app.listen(port, () => {
  console.log(`Server started on port ${port}`);
});
