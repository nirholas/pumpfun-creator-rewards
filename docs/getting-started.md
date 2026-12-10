# Getting started with pumpfun-creator-rewards

pumpfun-creator-rewards is a Node.js web app and JSON API that shows what a Pump.fun creator earned in fee-sharing rewards, by coin mint, wallet, username or social handle. It is not published to npm: run it from a clone.

## Install and run

Node 22.20+ or 24.5+ is required.

```bash
git clone https://github.com/nirholas/pumpfun-creator-rewards.git
cd pumpfun-creator-rewards
npm install
npm run dev      # http://localhost:3000
```

## Check your setup

Run the checks to confirm everything works on your machine:

```bash
npm ci
npm run lint && npm test && npm run build
```

Available commands:

| Command | Runs |
|---|---|
| `npm run dev` | `vite` |
| `npm run lint` | `node scripts/lint.js` |
| `npm test` | `node --test test/*.test.js` |
| `npm run build` | `vite build` |
| `npm run start` | `node server.js` |

## Next steps

- [Examples](./examples.md) shows runnable snippets.
- The [README](https://github.com/nirholas/pumpfun-creator-rewards#readme) is the complete reference.
- Found a problem? [Open an issue](https://github.com/nirholas/pumpfun-creator-rewards/issues).
