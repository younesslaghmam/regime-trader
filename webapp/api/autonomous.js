const {cronAuth,headers} = require('../lib/paper');
const {transport} = require('../lib/engine_transport');
const {telegramSender} = require('../lib/engine_alerts');
const {monitorSafely,legacySender}=require('../lib/telegram_monitor');
const {runAutonomous} = require('../lib/autonomous');

module.exports = async function handler(req,res) {
  headers(res);
  res.setHeader('Content-Type','application/json; charset=utf-8');
  if (req.method !== 'GET' || !cronAuth(req.headers.authorization)) {
    res.statusCode = req.method !== 'GET' ? 405 : 401;
    return res.end('{"ok":false}');
  }
  const deadline=Date.now()+54_000;
  try {
    if (!process.env.AUTO_PAPER_MODE || process.env.AUTO_PAPER_MODE === 'off')
      return res.end('{"ok":true,"status":"disabled"}');
    const result = await runAutonomous({io:transport(),send:legacySender(telegramSender)});
    await monitorSafely({deadline:Math.min(deadline,Date.now()+10_000)});
    if (!result.ok) res.statusCode = 502;
    return res.end(JSON.stringify(result));
  } catch {
    res.statusCode = 502;
    return res.end('{"ok":false}');
  }
};
