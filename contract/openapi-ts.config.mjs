// Run through scripts/api-contract/generate.mjs, which sets the input.
const config = {
  input: process.env.CONTRACT_SPEC,
  output: { path: './contract/generated' },
  plugins: [{ name: 'zod', definitions: false, requests: true, responses: true }],
};

export default config;
