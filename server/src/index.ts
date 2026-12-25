import { createKrikbuzzRuntime } from './app.js';

async function main(): Promise<void> {
  const runtime = await createKrikbuzzRuntime();
  const port = await runtime.startListening();

  console.log(
    `[krikbuzz] listening on http://localhost:${port} (ws: /ws, pubsub: ${runtime.pubsub.mode}, ai: ${runtime.ai.getProviderName()})`
  );

  const shutdown = async (signal: string) => {
    console.log(`[krikbuzz] received ${signal}, shutting down...`);
    await runtime.shutdown();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('[krikbuzz] fatal startup error:', err);
  process.exit(1);
});
