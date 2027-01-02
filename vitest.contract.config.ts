import { mergeConfig } from 'vitest/config';
import base from './vitest.config';
import { contractPlugin } from './contract/plugin';

// The unit suite again, with every mocked API answer and request body checked
// against the backend's OpenAPI document. Run with: npm run test:contract
export default mergeConfig(base, {
  plugins: [contractPlugin()],
  test: { setupFiles: ['./contract/vitest-setup.ts'] },
});
