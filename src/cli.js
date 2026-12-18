#!/usr/bin/env node
import crypto from 'node:crypto';
import path from 'node:path';
import { getLocalIPv4Addresses, getPrimaryLocalIP } from './network.js';
import { renderQRAscii } from './qr.js';
import { createTransferServer } from './server.js';

function parseArgs(argv) {
  const opts = {
    dir: path.resolve(process.cwd(), 'shared'),
    port: 8080,
    pin: String(crypto.randomInt(1000, 10000)),
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else if (arg === '-d' || arg === '--dir') {
      opts.dir = path.resolve(argv[++i] || '.');
    } else if (arg === '-p' || arg === '--port') {
      const p = Number.parseInt(argv[++i], 10);
      if (!Number.isNaN(p) && p >= 0 && p <= 65535) opts.port = p;
    } else if (arg === '--pin') {
      opts.pin = argv[++i] || '';
    } else if (arg === '--no-pin') {
      opts.pin = null;
    }
  }
  return opts;
}

function printHelp() {
  console.log(`
Local Wi-Fi File Transfer Tool

Usage:
  node src/cli.js [options]

Options:
  -d, --dir <path>    Folder to share & receive uploads (default: ./shared)
  -p, --port <port>   Port to listen on (default: 8080)
  --pin <code|"" >    Set a custom PIN (default: random 4-digit PIN)
  --no-pin            Disable PIN authentication
  -h, --help          Show this help message
`);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }

  const lanHost = getPrimaryLocalIP();
  const allIps = getLocalIPv4Addresses();

  const app = createTransferServer({
    shareDir: opts.dir,
    pin: opts.pin || null,
    lanHost,
    port: opts.port,
  });

  const info = await app.start();
  const localUrl = opts.pin
    ? `http://localhost:${info.port}/?pin=${encodeURIComponent(opts.pin)}`
    : `http://localhost:${info.port}`;

  console.log('');
  console.log('==================================================');
  console.log('  Local Wi-Fi File Transfer Tool');
  console.log('==================================================');
  console.log(`  Shared Folder : ${info.shareDir}`);
  console.log(`  Local (PC)    : ${localUrl}`);
  console.log(`  Wi-Fi (Phone) : ${info.connectUrl}`);
  if (allIps.length > 1) {
    console.log('  Other LAN IPs :');
    for (const entry of allIps.slice(1, 4)) {
      console.log(`    - http://${entry.address}:${info.port} (${entry.name})`);
    }
  }
  console.log(`  PIN           : ${opts.pin ? opts.pin : 'Disabled (--no-pin)'}`);
  console.log('--------------------------------------------------');
  console.log('  Scan this QR code with your phone camera:');
  console.log('');
  console.log(
    renderQRAscii(info.connectUrl)
      .split('\n')
      .map((line) => `  ${line}`)
      .join('\n')
  );
  console.log('');
  console.log('  Press Ctrl+C to stop the server.');
  console.log('==================================================');

  const shutdown = async () => {
    console.log('\nStopping server...');
    await app.stop();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
