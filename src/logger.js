const { AsyncLocalStorage } = require('async_hooks');
const config = require('./config');

// Keys whose values must never reach the logs (matched case-insensitively).
const SENSITIVE_KEYS = ['password', 'token', 'jwt', 'apikey', 'authorization', 'secret'];

class Logger {
  constructor() {
    // Carries the current request through async code (DB calls, factory calls)
    // so those logs can report the user without threading req everywhere.
    this.context = new AsyncLocalStorage();
  }

  // Express middleware: logs every HTTP request/response.
  // Register AFTER express.json() so req.body is parsed and the async context survives.
  httpLogger = (req, res, next) => {
    const send = res.send;
    res.send = (resBody) => {
      res.send = send;
      this.log(this.statusToLogLevel(res.statusCode), 'http', {
        method: req.method,
        path: req.originalUrl,
        statusCode: res.statusCode,
        authorized: !!req.headers.authorization,
        user: this.userOf(req),
        reqBody: req.body,
        resBody: this.parseBody(resBody),
      });
      return res.send(resBody);
    };
    this.context.run({ req }, next);
  };

  dbLogger(sql) {
    this.log('info', 'db', { user: this.currentUser(), sql: this.sanitizeSql(sql) });
  }

  factoryLogger(reqBody, resBody, statusCode) {
    this.log(statusCode >= 400 ? 'error' : 'info', 'factory', {
      user: this.currentUser(),
      statusCode,
      reqBody,
      resBody,
    });
  }

  unhandledErrorLogger(err) {
    this.log('error', 'unhandledError', {
      user: this.currentUser(),
      message: err?.message,
      statusCode: err?.statusCode ?? 500,
      stack: err?.stack,
    });
  }

  log(level, type, logData) {
    const labels = { component: config.logging.source, level, type };
    const values = [this.nowString(), JSON.stringify(this.sanitize(logData))];
    const logEvent = { streams: [{ stream: labels, values: [values] }] };
    this.sendLogToGrafana(logEvent);
  }

  currentUser() {
    return this.userOf(this.context.getStore()?.req);
  }

  userOf(req) {
    const user = req?.user;
    return user ? { id: user.id, email: user.email } : null;
  }

  parseBody(body) {
    if (typeof body !== 'string') return body;
    try {
      return JSON.parse(body);
    } catch {
      return body;
    }
  }

  statusToLogLevel(statusCode) {
    if (statusCode >= 500) return 'error';
    if (statusCode >= 400) return 'warn';
    return 'info';
  }

  nowString() {
    return (Date.now() * 1000000).toString();
  }

  // Recursively redact sensitive fields in objects/arrays.
  sanitize(data) {
    if (Array.isArray(data)) return data.map((d) => this.sanitize(d));
    if (data && typeof data === 'object') {
      const clean = {};
      for (const [key, value] of Object.entries(data)) {
        clean[key] = SENSITIVE_KEYS.includes(key.toLowerCase()) ? '*****' : this.sanitize(value);
      }
      return clean;
    }
    return data;
  }

  // Some queries inline values (e.g. updateUser), so scrub those too.
  sanitizeSql(sql) {
    return String(sql).replace(/(password|token)\s*=\s*'[^']*'/gi, "$1='*****'");
  }

  sendLogToGrafana(event) {
    if (!config.logging?.endpointUrl) return;
    fetch(config.logging.endpointUrl, {
      method: 'post',
      body: JSON.stringify(event),
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.logging.accountId}:${config.logging.apiKey}`,
      },
    })
      .then((res) => {
        if (!res.ok) console.log(`Failed to send log to Grafana: ${res.status}`);
      })
      .catch((err) => console.log('Failed to send log to Grafana:', err.message));
  }
}

module.exports = new Logger();
