#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startMdnsResponder } from './mdns.js';
import { getLocalIPv4Addresses, getPrimaryLocalIP } from './network.js';
import { renderQRAscii } from './qr.js';
import { createTransferServer } from './server.js';

function parseArgs(argv) {
  const opts = {
    dir: path.resolve(process.cwd(), 'shared'),
    port: 8080,
    pin: String(crypto.randomInt(1000, 10000)),
    readOnly: false,
    noDelete: false,
    mdns: true,
    https: false,
    cert: null,
    key: null,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') opts.help = true;
    else if (arg === '-d' || arg === '--dir') opts.dir = path.resolve(argv[++i] || '.');
    else if (arg === '-p' || arg === '--port') {
      const p = Number.parseInt(argv[++i], 10);
      if (!Number.isNaN(p) && p >= 0 && p <= 65535) opts.port = p;
    } else if (arg === '--pin') opts.pin = argv[++i] || '';
    else if (arg === '--no-pin') opts.pin = null;
    else if (arg === '--read-only') opts.readOnly = true;
    else if (arg === '--no-delete') opts.noDelete = true;
    else if (arg === '--no-mdns') opts.mdns = false;
    else if (arg === '--https') opts.https = true;
    else if (arg === '--cert') {
      opts.cert = path.resolve(argv[++i] || '');
      opts.https = true;
    } else if (arg === '--key') {
      opts.key = path.resolve(argv[++i] || '');
      opts.https = true;
    }
  }
  return opts;
}

function loadTlsOptions(opts) {
  if (!opts.https) return null;

  if (opts.cert && opts.key) {
    return {
      cert: fs.readFileSync(opts.cert),
      key: fs.readFileSync(opts.key),
    };
  }

  const certDir = path.join(os.homedir(), '.wifi-drop');
  const certPath = path.join(certDir, 'cert.pem');
  const keyPath = path.join(certDir, 'key.pem');

  if (!fs.existsSync(certPath) || !fs.existsSync(keyPath)) {
    fs.mkdirSync(certDir, { recursive: true });
    try {
      execFileSync(
        'openssl',
        [
          'req',
          '-x509',
          '-newkey',
          'rsa:2048',
          '-keyout',
          keyPath,
          '-out',
          certPath,
          '-days',
          '365',
          '-nodes',
          '-subj',
          '/CN=wifidrop.local',
        ],
        { stdio: 'ignore' }
      );
    } catch {
      throw new Error(
        'OpenSSL is required to auto-generate a self-signed certificate for --https, or pass --cert and --key.'
      );
    }
  }

  return {
    cert: fs.readFileSync(certPath),
    key: fs.readFileSync(keyPath),
  };
}

function printHelp() {
  console.log(`
Local Wi-Fi File Transfer Tool (Wi-Fi Drop)

Usage:
  node src/cli.js [options]

Options:
  -d, --dir <path>    Folder to share & receive uploads (default: ./shared)
  -p, --port <port>   Port to listen on (default: 8080)
  --pin <code>        Set a custom PIN (default: random 4-digit PIN)
  --no-pin            Disable PIN authentication
  --read-only         Disable uploads and file deletions
  --no-delete         Allow uploads but disable file deletions
  --no-mdns           Disable wifidrop.local mDNS responder
  --https             Serve over HTTPS (auto-generates self-signed cert via openssl)
  --cert <path>       TLS certificate path (enables --https)
  --key <path>        TLS private key path (enables --https)
  -h, --help          Show this help message
`);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }

  const tlsOptions = loadTlsOptions(opts);
  let currentIp = getPrimaryLocalIP();
  const allIps = getLocalIPv4Addresses();
  const mdnsHostname = 'wifidrop.local';

  const mdns = opts.mdns
    ? startMdnsResponder({ hostname: mdnsHostname, getIp: () => currentIp })
    : null;
  const mdnsActive = mdns ? await mdns.start() : false;

  const app = createTransferServer({
    shareDir: opts.dir,
    pin: opts.pin || null,
    lanHost: currentIp,
    allHosts: allIps,
    mdnsHost: mdnsActive ? mdnsHostname : null,
    port: opts.port,
    readOnly: opts.readOnly,
    noDelete: opts.noDelete,
    tlsOptions,
  });

  const info = await app.start();
  const localUrl = opts.pin
    ? `${info.protocol}://localhost:${info.port}/?pin=${encodeURIComponent(opts.pin)}`
    : `${info.protocol}://localhost:${info.port}`;

  console.log('');
  console.log('==================================================');
  console.log('  Local Wi-Fi File Transfer Tool (Wi-Fi Drop)');
  console.log('==================================================');
  console.log(`  Shared Folder : ${info.shareDir}`);
  console.log(`  Local (PC)    : ${localUrl}`);
  console.log(`  Wi-Fi (Share) : ${info.connectUrl}`);
  if (mdnsActive) {
    const mdnsUrl = opts.pin
      ? `${info.protocol}://${mdnsHostname}:${info.port}/?pin=${encodeURIComponent(opts.pin)}`
      : `${info.protocol}://${mdnsHostname}:${info.port}`;
    console.log(`  mDNS (.local) : ${mdnsUrl}`);
  }
  if (allIps.length > 1) {
    console.log('  Other LAN IPs :');
    for (const entry of allIps.slice(1, 4)) {
      console.log(`    - ${info.protocol}://${entry.address}:${info.port} (${entry.name})`);
    }
  }
  console.log(`  PIN           : ${opts.pin ? opts.pin : 'Disabled (--no-pin)'}`);
  if (opts.readOnly) console.log('  Mode          : Read-Only (--read-only)');
  else if (opts.noDelete) console.log('  Mode          : No-Delete (--no-delete)');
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
  console.log('  Watching for Wi-Fi IP changes automatically...');
  console.log('  Press Ctrl+C to stop the server.');
  console.log('==================================================');

  // Watch for Wi-Fi / Hotspot IP changes every 4 seconds
  const ipWatcher = setInterval(() => {
    const nextIp = getPrimaryLocalIP();
    const nextAll = getLocalIPv4Addresses();
    if (nextIp !== currentIp) {
      currentIp = nextIp;
      const updatedUrl = app.updateLanHost(nextIp, nextAll);
      if (mdnsActive) mdns.announce();
      console.log(`\n[Wi-Fi IP Changed] New share link: ${updatedUrl}`);
    }
  }, 4000);
  ipWatcher.unref();

  const shutdown = async () => {
    clearInterval(ipWatcher);
    if (mdns) mdns.stop();
    console.log('\nStopping server...');
    await app.stop();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('Failed to start server:', err.message || err);
  process.exit(1);
});
