let app;
let dbModule;
let initError = null;

module.exports = async (req, res) => {
  if (!app && !initError) {
    try {
      dbModule = require('../db');
      await dbModule.ensureDb();
      app = require('../server');
    } catch (err) {
      console.error('Vercel Function Init Error:', err);
      initError = err;
    }
  }

  if (initError) {
    res.statusCode = 500;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.end(`
      <!DOCTYPE html>
      <html>
      <head><title>Vercel Server Error</title></head>
      <body style="font-family: monospace, sans-serif; padding: 25px; background: #0d1117; color: #ff7b72;">
        <h2 style="color: #f85149; border-bottom: 1px solid #30363d; padding-bottom: 10px;">Server Initialization Error</h2>
        <p style="color: #c9d1d9;">An error occurred while initializing the server on Vercel:</p>
        <pre style="background: #161b22; color: #e6edf3; padding: 20px; border-radius: 6px; border: 1px solid #30363d; overflow-x: auto; font-size: 14px; line-height: 1.5;">${initError.stack || initError.message || initError}</pre>
      </body>
      </html>
    `);
  }

  return app(req, res);
};
