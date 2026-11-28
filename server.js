import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import quoteHandler from './api/quote.js';
import trackHandler from './api/track.js';
import healthHandler from './api/health.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const publicDir = path.join(__dirname, 'public');

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.disable('x-powered-by');
app.use(express.json({ limit: '32kb' }));

app.post('/api/quote', quoteHandler);
app.get('/api/track', trackHandler);
app.get('/api/health', healthHandler);

app.use(express.static(publicDir, { extensions: ['html'] }));

app.use((req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ ok: false, error: 'Endpoint not found' });
  }
  return res.status(404).sendFile(path.join(publicDir, '404.html'));
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`SwiftMove Logistics running at http://0.0.0.0:${PORT}`);
});
