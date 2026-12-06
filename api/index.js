let app;
let initError = null;

try {
  app = require('../server');
} catch (err) {
  console.error('Initialization error:', err);
  initError = err;
}

module.exports = (req, res) => {
  if (initError) {
    res.statusCode = 500;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.end(`
      <!DOCTYPE html>
      <html>
      <head><title>Server Error</title></head>
      <body style="font-family: sans-serif; padding: 20px; background: #111; color: #ff6b6b;">
        <h2>Server Initialization Error</h2>
        <pre style="background: #222; color: #fff; padding: 15px; border-radius: 5px; overflow-x: auto;">${initError.stack || initError.message || initError}</pre>
      </body>
      </html>
    `);
  }
  return app(req, res);
};
