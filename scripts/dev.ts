import { context } from 'esbuild';
import { buildOptions } from '../packages/web/scripts/build.ts';
import { startServer } from '../packages/server/src/main.ts';

const compiler = await context({
  ...buildOptions,
  define: { 'process.env.NODE_ENV': '"development"' },
});
await compiler.rebuild();
await compiler.watch();
const server = startServer();
server.once('error', () => {
  void compiler.dispose();
});
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, () => {
    server.closeAllConnections();
    server.close();
    void compiler.dispose();
  });
