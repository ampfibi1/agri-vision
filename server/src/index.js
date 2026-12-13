import { getConfig } from './config.js';
import { createApp } from './app.js';

const config = getConfig();
const app = createApp({ config });

app.listen(config.port, '0.0.0.0', () => {
  console.log(
    `[Agri-Vision Server] Listening on http://0.0.0.0:${config.port} (Gemini configured: ${Boolean(
      config.geminiApiKey
    )})`
  );
});
